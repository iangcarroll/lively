import Foundation
import os

/// The provider-specific half of a realtime speech WebSocket: how to open a
/// session, frame audio, and read the server's messages.
protocol SocketDialect: AnyObject {
    /// Called before every connection. Throw `SocketSetupError.fail` to stop;
    /// any other error reconnects with backoff.
    func makeRequest(for stream: SocketStream) async throws -> URLRequest
    /// Sent first on every new connection, before any audio.
    func openingMessages() -> [URLSessionWebSocketTask.Message]
    func audioMessage(_ chunk: Data) -> URLSessionWebSocketTask.Message
    /// Sent on a clean stop while the session is up.
    var endOfAudioMessage: URLSessionWebSocketTask.Message? { get }
    /// True when the server never acknowledges the session, so it's ready as
    /// soon as the socket opens. Otherwise `receive` returns `.ready`.
    var readyWhenOpen: Bool { get }
    /// Shown when the server rejects the API key.
    var rejectedKeyMessage: String { get }
    /// The server rejected the key, during the handshake or in a message.
    /// Return `.fail` to stop, or `.retry` to reconnect with a new request.
    func keyRejected() -> SocketSignal
    func receive(_ message: URLSessionWebSocketTask.Message, on stream: SocketStream) -> SocketSignal
    /// The live session was torn down after it had started.
    func sessionDidReset(_ stream: SocketStream)
    /// A connection is up and can take audio.
    func sessionDidOpen(_ stream: SocketStream)
    /// A connection failed before it was ready.
    func connectFailed(_ stream: SocketStream)

    /// Keeps an idle session open while audio is paused. Nil when the server
    /// can't idle, so pausing stops instead.
    var keepaliveMessage: URLSessionWebSocketTask.Message? { get }
    /// Sent when audio pauses, so the server finishes what it has heard.
    var pauseMessage: URLSessionWebSocketTask.Message? { get }

    /// Reconnect when audio has gone out but nothing has come back for this
    /// long. Only for servers that reply steadily while audio flows.
    var stallTimeout: Duration? { get }
    /// True when the server can take a second session at once, for catch-up
    /// replay and make-before-break handover. The dialect then has to keep
    /// separate state per stream.
    var supportsSideStreams: Bool { get }
    /// True while the stream is partway through an utterance, so a handover
    /// should wait for `.boundary`.
    func isMidUtterance(on stream: SocketStream) -> Bool
    /// A catch-up or handed-over stream has closed; no more messages will come.
    func sideStreamDidEnd(_ stream: SocketStream)
    /// True when the server says how much audio it has finalized, so audio
    /// past that point can be sent again after the session drops.
    var reportsFinalizedAudio: Bool { get }
    /// How much of the stream's audio the server has finalized so far.
    func finalizedAudio(on stream: SocketStream) -> TimeInterval
}

extension SocketDialect {
    func keyRejected() -> SocketSignal { .fail(rejectedKeyMessage, .authentication) }
    func sessionDidOpen(_ stream: SocketStream) {}
    func connectFailed(_ stream: SocketStream) {}
    var keepaliveMessage: URLSessionWebSocketTask.Message? { nil }
    var pauseMessage: URLSessionWebSocketTask.Message? { nil }
    var stallTimeout: Duration? { nil }
    var supportsSideStreams: Bool { false }
    func isMidUtterance(on stream: SocketStream) -> Bool { false }
    func sideStreamDidEnd(_ stream: SocketStream) {}
    var reportsFinalizedAudio: Bool { false }
    func finalizedAudio(on stream: SocketStream) -> TimeInterval { 0 }
}

enum SocketSetupError: Error {
    /// Permanent: stop and report.
    case fail(String, SpeechFailureCause = .unspecified)
}

enum SocketSignal {
    case none
    /// The session accepted its settings and can take audio.
    case ready
    /// An utterance just ended, so audio can move to another socket here.
    case boundary
    /// Transient: reconnect with backoff. `throttled` backs off for longer,
    /// for limits such as too many concurrent connections.
    case retry(String, throttled: Bool = false)
    /// Permanent: stop and report.
    case fail(String, SpeechFailureCause = .unspecified)
}

/// One server session. The live stream gets the microphone; a catch-up
/// stream replays speech that was held while the network was down.
struct SocketStream: Hashable {
    let id: Int
    let isCatchUp: Bool
}

/// A WebSocket that survives flaky networks, shared by all speech engines.
///
/// - A single writer task per socket keeps messages in order.
/// - Pings every 4 s keep NAT mappings alive and find dead sockets. Dialects
///   that reply steadily also get a stall watchdog, which finds a dead socket
///   in `stallTimeout` (2.5 s for Soniox).
/// - The socket is ready as soon as its handshake completes. An attempt that
///   isn't up after `hedgeDelay` is raced by a second one, so a packet lost
///   on a bad network doesn't hold up the connect.
/// - Reconnects use jittered exponential backoff, and retry at once when the
///   network comes back.
/// - While the socket is down, audio is held in a bounded backlog. On
///   reconnect, silence is cut out of it. A short remainder is sent ahead of
///   live audio; a long one goes to a separate catch-up session, so live
///   speech isn't stuck behind it (Soniox works through a burst at only about
///   1.15× real time). Dialects without side streams replay the retained
///   speech on the primary before new live audio.
/// - Soniox resumes the same stream across path changes and short transport losses.
///   When no reconnect is offered, a second socket opens on the new path and
///   audio moves to it at the next utterance boundary (make-before-break).
/// - Audio the server hasn't finalized is kept until it is. When a session
///   drops, that audio goes back in the backlog and is sent again, so words
///   that were in flight aren't lost.
/// - While paused, a live session is kept open with keepalives, so resuming
///   doesn't reconnect. `prewarm()` opens one that way before listening starts.
final class ResilientSocket {
    var onStatus: (SpeechEngineStatus) -> Void = { _ in }

    private(set) var status: SpeechEngineStatus = .idle {
        didSet {
            guard status != oldValue else { return }
            debugLog("status \(status)")
            onStatus(status)
        }
    }

    /// About 60 s of audio at 80 ms per chunk.
    private static let maxBacklog = 750
    /// Backlog speech beyond this goes to a catch-up session.
    private static let catchUpThreshold: TimeInterval = 3
    /// Catch-up translations later than this aren't worth showing.
    private static let catchUpDeadline: Duration = .seconds(30)
    /// A handover waits at most this long for an utterance boundary.
    private static let handoverWait: Duration = .seconds(8)
    /// An old socket gets this long to finish its last utterance.
    private static let drainDeadline: Duration = .seconds(10)
    /// A good connect takes about 0.5 s (Tools/probe/ASIA_LATENCY.md §2), and
    /// one over a slow network a couple of seconds. Every attempt uses up a
    /// broker key, so only a clearly stuck one gets raced.
    private static let hedgeDelay: Duration = .seconds(2)
    /// Soniox closes a session after 20 s without audio or a keepalive.
    private static let keepaliveInterval: Duration = .seconds(8)

    private unowned let dialect: SocketDialect
    private var isRunning = false
    private var isPaused = false
    /// A server that ends its session on pause must finish its old response
    /// before fresh microphone audio can start a replacement session.
    private var isResumingAfterDrain = false
    private let opens = OpenWatcher()
    private let session: URLSession
    private var nextStreamID = 0

    /// The connection that gets live audio.
    private var primary: Connection?
    /// A connection on a new network path, waiting to take over.
    private var standby: Connection?
    private var handoverTimer: Task<Void, Never>?
    /// Old and catch-up connections finishing their work.
    private var side: [Connection] = []
    private var reconnectTask: Task<Void, Never>?
    private var hedgeTask: Task<Void, Never>?
    private var keepaliveTask: Task<Void, Never>?
    /// A stopped microphone may still have accepted audio waiting to connect,
    /// or an end-of-audio response from a server that cannot stay warm.
    private var pauseDrainTask: Task<Void, Never>?

    private var failures = 0
    private var throttled = false
    private var backlog: [Data] = []
    /// Failed catch-up sessions retain their unfinished audio across a path
    /// outage. The original deadline bounds both backoff and offline waiting.
    private struct CatchUpRetry {
        let audio: [Data]
        let deadline: ContinuousClock.Instant
        let readyAt: ContinuousClock.Instant
        let attempt: Int
    }
    private var catchUpRetries: [CatchUpRetry] = []
    private var catchUpRetryTask: Task<Void, Never>?
    var networkAvailable = true {
        didSet {
            guard networkAvailable != oldValue else { return }
            if !networkAvailable {
                isResumingAfterDrain = false
                keepaliveTask?.cancel()
                keepaliveTask = nil
                if !isPaused {
                    pauseDrainTask?.cancel()
                    pauseDrainTask = nil
                }
                reconnectTask?.cancel()
                reconnectTask = nil
                hedgeTask?.cancel()
                dropStandby()
                if let primary, primary.reconnect?.resumeRequest != nil {
                    suspend(primary)
                } else {
                    tearDownPrimary(keepingAudio: true)
                }
                side.forEach { closeSide($0) }
                if isRunning, isPaused { schedulePauseDrainDeadline() }
                if isRunning { status = .reconnecting }
            } else if isRunning, !isPaused, primary == nil || status == .reconnecting {
                if let primary, primary.isSuspended { retryResume(primary) } else { connect() }
            }
            resumeCatchUpRetries()
        }
    }

    #if DEBUG
    /// While set, every socket acts as if the network silently dropped its
    /// packets, and new connections fail. For testing recovery.
    private var blackholeUntil: ContinuousClock.Instant?
    #endif

    init(dialect: SocketDialect) {
        self.dialect = dialect
        session = URLSession(configuration: .default, delegate: opens, delegateQueue: nil)
    }

    deinit {
        session.finishTasksAndInvalidate()
    }

    func start() {
        isResumingAfterDrain = false
        endPause()
        isRunning = true
        failures = 0
        throttled = false
        backlog.removeAll()
        clearCatchUpRetries()
        connect()
        #if DEBUG
        scheduleSimulatedDropouts()
        #endif
    }

    /// Opens a session before anyone speaks, held like a pause, so the first
    /// `resume()` doesn't wait on the connect. Does nothing for a server that
    /// can't idle.
    func prewarm() {
        guard !isRunning, dialect.keepaliveMessage != nil else { return }
        start()
        isPaused = true
        debugLog("prewarming")
    }

    func stop() {
        isResumingAfterDrain = false
        endPause()
        isRunning = false
        hedgeTask?.cancel()
        if let primary, primary.isReady, let end = dialect.endOfAudioMessage { primary.send(end) }
        tearDownPrimary(keepingAudio: false)
        dropStandby()
        side.forEach { closeSide($0) }
        clearCatchUpRetries()
        backlog.removeAll()
        status = .idle
    }

    func send(_ chunk: Data) {
        guard isRunning, !isPaused else { return }
        if let primary, primary.isReady, !primary.isEnding {
            enqueueAudio(chunk, on: primary)
        } else {
            backlog.append(chunk)
            trimBacklog()
        }
    }

    /// Move a resumable stream to the new path, or prepare a fresh standby.
    func networkPathChanged() {
        // A paused session finds out from its pings if the old path died.
        guard isRunning, !isPaused, networkAvailable else { return }
        guard let primary, primary.isReady else {
            // Still connecting, maybe over the old path: start over on the new one.
            if status == .reconnecting || status == .connecting {
                failures = 0
                connect()
            }
            return
        }
        if primary.reconnect?.resumeRequest != nil {
            if !primary.isSuspended { suspend(primary) }
            return
        }
        guard dialect.supportsSideStreams, standby == nil else { return }
        let connection = makeConnection(isCatchUp: false)
        standby = connection
        open(connection)
    }

    /// Stops taking audio but keeps the live session open, so `resume()` is
    /// instant. Accepted audio still waiting to connect is finalized once
    /// ready; servers that cannot idle get a bounded window to finish it.
    func pause() {
        guard isRunning, !isPaused else { return }
        isPaused = true
        hedgeTask?.cancel()
        dropStandby()
        if let primary, primary.isReady, !primary.isEnding {
            finishPausedAudio(on: primary)
            if !networkAvailable { schedulePauseDrainDeadline() }
        } else {
            schedulePauseDrainDeadline()
        }
    }

    private func finishPausedAudio(on primary: Connection) {
        flushBacklog(to: primary)
        primary.awaitingReplySince = nil
        if let keepalive = dialect.keepaliveMessage {
            pauseDrainTask?.cancel()
            pauseDrainTask = nil
            if primary.hasSentAudio, let message = dialect.pauseMessage { primary.send(message) }
            startKeepalive(on: primary, message: keepalive)
        } else {
            primary.isEnding = true
            if let end = dialect.endOfAudioMessage { primary.send(end) }
            schedulePauseDrainDeadline()
        }
    }

    private func schedulePauseDrainDeadline() {
        guard pauseDrainTask == nil else { return }
        pauseDrainTask = Task { [weak self] in
            try? await Task.sleep(for: Self.drainDeadline)
            guard !Task.isCancelled, let self else { return }
            if self.isResumingAfterDrain { self.replaceDrainedSession() }
            else if self.isPaused { self.stop() }
        }
    }

    private func replaceDrainedSession() {
        isResumingAfterDrain = false
        pauseDrainTask?.cancel()
        pauseDrainTask = nil
        // connect() closes the old turn before the replacement can emit text.
        // Fresh audio held during the drain remains in the backlog.
        connect()
    }

    private func startKeepalive(on primary: Connection, message: URLSessionWebSocketTask.Message) {
        keepaliveTask?.cancel()
        keepaliveTask = Task { [weak primary] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.keepaliveInterval)
                guard !Task.isCancelled, let primary, !primary.isClosed else { return }
                if primary.reconnect?.resumeRequest == nil { primary.send(message) }
            }
        }
    }

    /// Takes audio again, on the paused session if it's still up.
    func resume() {
        let wasPaused = isPaused
        endPause()
        if wasPaused, isRunning, primary?.isEnding == true {
            isResumingAfterDrain = true
            schedulePauseDrainDeadline()
            status = .connecting
            return
        }
        guard wasPaused, isRunning else {
            start()
            return
        }
        guard let primary else {
            connect()
            return
        }
        // A prewarmed session still connecting: audio waits in the backlog.
        if primary.isSuspended {
            if networkAvailable, primary.socket == nil { retryResume(primary) }
            return
        }
        guard primary.isReady else { return }
        debugLog("resumed stream \(primary.stream.id)")
        status = .live
    }

    private func endPause() {
        isPaused = false
        pauseDrainTask?.cancel()
        pauseDrainTask = nil
        keepaliveTask?.cancel()
        keepaliveTask = nil
    }

    // MARK: - Connection

    /// One WebSocket and the tasks that serve it.
    private final class Connection {
        let stream: SocketStream
        var socket: URLSessionWebSocketTask?
        var reconnect: SonioxReconnect?
        var isSuspended: Bool { reconnect?.deadline != nil }
        var sentBeforeDrop = 0
        var outbox: AsyncStream<URLSessionWebSocketTask.Message>.Continuation?
        var tasks: [Task<Void, Never>] = []
        var isReady = false
        var isClosed = false
        var hasSentAudio = false
        /// End-of-audio was sent; this connection can only return final text.
        var isEnding = false
        /// When audio first went out after the last server message.
        var awaitingReplySince: ContinuousClock.Instant?
        /// Audio to send once ready, then end the stream (catch-up only).
        var replay: [Data] = []
        /// When a catch-up stream stops trying (catch-up only).
        var deadline: ContinuousClock.Instant = .now
        /// Earlier catch-up streams that failed with this replay.
        var attempt = 0
        /// Audio sent that the server hasn't finalized, oldest first, when
        /// the dialect reports it.
        var unconfirmed: [Data] = []
        /// Where `unconfirmed` starts in the stream's audio, in seconds.
        var unconfirmedStart: TimeInterval = 0
        let createdAt = ContinuousClock.now

        init(stream: SocketStream) {
            self.stream = stream
        }

        func send(_ message: URLSessionWebSocketTask.Message) {
            reconnect?.record(message)
            if !isSuspended { outbox?.yield(message) }
        }

        func close() {
            isClosed = true
            disconnect(with: .normalClosure)
        }

        func disconnect(with code: URLSessionWebSocketTask.CloseCode) {
            tasks.forEach { $0.cancel() }
            tasks.removeAll()
            outbox?.finish()
            outbox = nil
            socket?.cancel(with: code, reason: nil)
            socket = nil
        }
    }

    private func makeConnection(isCatchUp: Bool) -> Connection {
        nextStreamID += 1
        return Connection(stream: SocketStream(id: nextStreamID, isCatchUp: isCatchUp))
    }

    private func connect() {
        guard isRunning else { return }
        guard networkAvailable else {
            status = .reconnecting
            return
        }
        reconnectTask?.cancel()
        reconnectTask = nil
        tearDownPrimary(keepingAudio: true)
        status = failures == 0 ? .connecting : .reconnecting
        let connection = makeConnection(isCatchUp: false)
        primary = connection
        open(connection)
        scheduleHedge(for: connection)
    }

    /// On a lossy network one attempt can sit for seconds on a lost packet.
    /// If it isn't up after `hedgeDelay`, a second attempt races it as the
    /// standby, and whichever opens first carries the audio.
    private func scheduleHedge(for connection: Connection) {
        hedgeTask?.cancel()
        guard dialect.supportsSideStreams, !throttled else { return }
        hedgeTask = Task { [weak self, weak connection] in
            try? await Task.sleep(for: Self.hedgeDelay)
            guard !Task.isCancelled, let self, let connection, connection === self.primary,
                  !connection.isReady, self.standby == nil, self.networkAvailable else { return }
            self.debugLog("stream \(connection.stream.id) is slow to open; racing another")
            let hedge = self.makeConnection(isCatchUp: false)
            self.standby = hedge
            self.open(hedge)
        }
    }

    /// Fetches a request, then opens the socket and starts its tasks.
    private func open(_ connection: Connection) {
        connection.tasks.append(Task { [weak self, weak connection] in
            guard let self else { return }
            do {
                #if DEBUG
                if self.isBlackholed { throw URLError(.notConnectedToInternet) }
                if connection === self.primary { await self.simulateSlowConnect() }
                #endif
                guard let stream = connection?.stream else { return }
                let request = try await self.dialect.makeRequest(for: stream)
                guard let connection, !connection.isClosed, !Task.isCancelled else { return }
                self.debugLog("stream \(stream.id) has its request after \(connection.createdAt.duration(to: .now))")
                self.start(connection, request: request)
            } catch SocketSetupError.fail(let message, let cause) {
                guard let connection, !connection.isClosed else { return }
                self.connection(connection, failed: .fail(message, cause))
            } catch {
                guard let connection, !connection.isClosed else { return }
                self.connection(connection, failed: .retry(String(localized: "Couldn't connect")))
            }
        })
    }

    private func start(_ connection: Connection, request: URLRequest) {
        var request = request
        request.timeoutInterval = 5
        let socket = session.webSocketTask(with: request)
        socket.maximumMessageSize = 4 * 1024 * 1024
        connection.socket = socket

        let (stream, continuation) = AsyncStream<URLSessionWebSocketTask.Message>.makeStream()
        connection.outbox = continuation
        let resuming = connection.isSuspended
        if dialect.readyWhenOpen && !resuming { opens.expect(socket) }
        socket.resume()
        if resuming, let reconnect = connection.reconnect {
            continuation.yield(reconnect.handshake)
            connection.tasks.append(Task { [weak self, weak connection] in
                try? await Task.sleep(for: .seconds(5))
                guard !Task.isCancelled, let self, let connection, connection.isSuspended else { return }
                self.suspend(connection)
            })
        } else {
            let opening = dialect.openingMessages()
            if opening.first?.jsonObject?["enable_reconnect"] as? Bool == true {
                connection.reconnect = SonioxReconnect(request: request, capacity: Self.maxBacklog)
            }
            opening.forEach { continuation.yield($0) }
        }

        connection.tasks.append(Task { [weak self, weak connection] in
            for await message in stream {
                #if DEBUG
                if self?.isBlackholed == true { continue }
                #endif
                do {
                    try await socket.send(message)
                } catch {
                    guard let self, let connection, connection.socket === socket else { return }
                    self.connection(connection, failed: .retry(String(localized: "Send failed")))
                    return
                }
            }
        })

        connection.tasks.append(Task { [weak self, weak connection] in
            while !Task.isCancelled {
                do {
                    let message = try await socket.receive()
                    guard let self, let connection, connection.socket === socket else { return }
                    #if DEBUG
                    if self.isBlackholed { continue }
                    #endif
                    if self.handleReconnectMessage(message, on: connection) { continue }
                    connection.awaitingReplySince = nil
                    let signal = self.dialect.receive(message, on: connection.stream)
                    self.confirmAudio(on: connection)
                    self.connection(connection, received: signal)
                } catch {
                    guard let self, let connection, connection.socket === socket else { return }
                    self.connection(connection, failed: .retry(String(localized: "Receive failed")))
                    return
                }
            }
        })

        connection.tasks.append(Task { [weak self, weak connection, opens, readyWhenOpen = dialect.readyWhenOpen] in
            if readyWhenOpen && !resuming {
                let opened = await opens.waitForOpen(socket, timeout: .seconds(5))
                guard let self, let connection, connection.socket === socket else { return }
                // A Soniox offer can win the race with the open delegate.
                if !connection.isReady {
                    guard opened else {
                        self.connection(connection, failed: .retry(String(localized: "Handshake timed out")))
                        return
                    }
                    self.debugLog("stream \(connection.stream.id) opened after \(connection.createdAt.duration(to: .now))")
                    self.connection(connection, received: .ready)
                }
            }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled else { return }
                if connection?.reconnect?.resumeRequest != nil { continue }
                let alive = await Self.ping(socket, timeout: .seconds(5))
                guard let self, let connection, connection.socket === socket else { return }
                if !alive {
                    self.connection(connection, failed: .retry(String(localized: "Ping timed out")))
                    return
                }
            }
        })

        if let timeout = dialect.stallTimeout {
            connection.tasks.append(Task { [weak self, weak connection] in
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(250))
                    guard let self, let connection, connection.socket === socket else { return }
                    if !connection.isSuspended, let since = connection.awaitingReplySince, since.duration(to: .now) > timeout {
                        self.connection(connection, failed: .retry(String(localized: "No reply from the server")))
                        return
                    }
                }
            })
        }
    }

    // MARK: - Soniox stream reconnect

    private func handleReconnectMessage(_ message: URLSessionWebSocketTask.Message, on connection: Connection) -> Bool {
        guard let state = connection.reconnect, let json = message.jsonObject else { return false }
        let type = json["type"] as? String
        if connection.isSuspended {
            guard type == "reconnected",
                  let replay = state.acceptResume(json, sentBeforeDrop: connection.sentBeforeDrop) else {
                abandonResume(connection)
                return true
            }
            replay.forEach { connection.outbox?.yield($0) }
            connection.awaitingReplySince = replay.isEmpty || isPaused ? nil : .now
            startSonioxPings(on: connection)
            if connection === primary { status = .live }
            return true
        }
        if type == "reconnect" {
            if state.acceptOffer(json) {
                startSonioxPings(on: connection)
                if !connection.isReady { self.connection(connection, received: .ready) }
            } else {
                connection.reconnect = nil
            }
            return true
        }
        if type == "pong" {
            state.pong(json["id"] as? Int)
            return true
        }
        if json["error_type"] as? String == "connection_replaced" {
            abandonResume(connection)
            return true
        }
        if state.token == nil {
            // A server can accept the start request without offering reconnect.
            connection.reconnect = nil
        } else if let sequence = json["seq"] as? Int {
            if sequence <= state.lastSequence { return true }
            guard sequence == state.lastSequence + 1 else {
                suspend(connection)
                return true
            }
            state.lastSequence = sequence
        }
        return false
    }

    private func startSonioxPings(on connection: Connection) {
        connection.tasks.append(Task { [weak self, weak connection] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                guard !Task.isCancelled, let self, let connection, let state = connection.reconnect else { return }
                guard let ping = state.ping() else {
                    self.suspend(connection)
                    return
                }
                connection.outbox?.yield(ping)
            }
        })
    }

    /// Keep the logical stream, parser and ordered outbox through a transport loss.
    private func suspend(_ connection: Connection) {
        guard let state = connection.reconnect else { return }
        let retrying = connection.isSuspended
        if !retrying {
            state.deadline = .now + .seconds(20)
            connection.sentBeforeDrop = state.requestCount
        }
        connection.disconnect(with: .goingAway)
        if connection === primary {
            hedgeTask?.cancel()
            dropStandby()
            status = .reconnecting
        }
        guard networkAvailable else { return }
        if retrying {
            connection.tasks.append(Task { [weak self, weak connection] in
                try? await Task.sleep(for: .milliseconds(300))
                guard !Task.isCancelled, let connection else { return }
                self?.retryResume(connection)
            })
        } else {
            retryResume(connection)
        }
    }

    private func retryResume(_ connection: Connection) {
        guard !connection.isClosed, networkAvailable, connection.socket == nil,
              let state = connection.reconnect, let deadline = state.deadline,
              let request = state.resumeRequest else { return }
        guard ContinuousClock.now < deadline else {
            abandonResume(connection)
            return
        }
        start(connection, request: request)
    }

    private func abandonResume(_ connection: Connection) {
        connection.reconnect = nil
        if connection === primary {
            tearDownPrimary(keepingAudio: true)
            handleFailure()
        } else if connection === standby {
            dropStandby()
        } else {
            closeSide(connection)
        }
    }

    // MARK: - Events

    private func connection(_ connection: Connection, received signal: SocketSignal) {
        if connection === primary {
            handlePrimary(signal)
        } else if connection === standby {
            switch signal {
            case .ready:
                connection.isReady = true
                dialect.sessionDidOpen(connection.stream)
                standbyBecameReady()
            case .retry, .fail:
                dropStandby()
            case .none, .boundary:
                break
            }
        } else {
            switch signal {
            case .ready:
                connection.isReady = true
                dialect.sessionDidOpen(connection.stream)
                if connection.stream.isCatchUp { sendReplay(on: connection) }
            case .retry, .fail:
                // Includes the server finishing after end of audio.
                closeSide(connection)
            case .none, .boundary:
                break
            }
        }
    }

    private func connection(_ connection: Connection, failed signal: SocketSignal) {
        if case .retry(let reason, _) = signal { debugLog("stream \(connection.stream.id) failed: \(reason)") }
        if connection.reconnect?.resumeRequest != nil, case .retry = signal {
            if connection.isSuspended, let response = connection.socket?.response as? HTTPURLResponse,
               (400..<500).contains(response.statusCode) {
                abandonResume(connection)
            } else {
                suspend(connection)
            }
            return
        }
        if !connection.isReady { dialect.connectFailed(connection.stream) }
        if connection === primary {
            handlePrimary(signal)
        } else if connection === standby {
            dropStandby()
        } else {
            closeSide(connection)
        }
    }

    private func handlePrimary(_ signal: SocketSignal) {
        guard let primary else { return }
        switch signal {
        case .none:
            break
        case .ready:
            guard !primary.isReady else { return }
            primary.isReady = true
            dialect.sessionDidOpen(primary.stream)
            // It won the race; a hedge still connecting isn't needed.
            hedgeTask?.cancel()
            dropStandby()
            primaryIsUp(primary)
        case .boundary:
            if standby?.isReady == true { handOver() }
        case .retry(_, let isThrottled):
            if isResumingAfterDrain {
                replaceDrainedSession()
                return
            }
            throttled = throttled || isThrottled
            handleFailure()
        case .fail(let message, let cause):
            fail(message, cause)
        }
    }

    /// The primary can take audio: send what was held, or hold a prewarmed
    /// session open until audio comes.
    private func primaryIsUp(_ primary: Connection) {
        failures = 0
        throttled = false
        if isPaused {
            debugLog("stream \(primary.stream.id) is warm")
            finishPausedAudio(on: primary)
        } else {
            flushBacklog(to: primary)
        }
        status = .live
    }

    private func handleFailure() {
        guard isRunning else { return }
        // A prewarm racing a slow attempt falls back to the other one.
        // (A paused session has no standby.)
        if isPaused, standby != nil {
            promoteStandby()
            return
        }
        // Nobody is waiting on a paused session; reconnect when they come back.
        if isPaused, backlog.isEmpty || !networkAvailable {
            debugLog("paused session dropped")
            stop()
            return
        }

        if let response = primary?.socket?.response as? HTTPURLResponse {
            if response.statusCode == 401 || response.statusCode == 403,
               case .fail(let message, let cause) = dialect.keyRejected() {
                fail(message, cause)
                return
            }
            if response.statusCode == 429 { throttled = true }
        }

        // A socket already opening on a new path, or racing this one, takes over at once.
        if standby != nil {
            promoteStandby()
            return
        }

        tearDownPrimary(keepingAudio: true)
        failures += 1
        status = .reconnecting
        // 0.3 s, 0.6 s, 1.2 s… capped at 6 s, with jitter so clients don't
        // sync up. When the server says too many connections are open, start
        // at 5 s and go up to 30 s, so side sessions can't loop against the limit.
        let base = throttled
            ? min(30.0, 5 * pow(2.0, Double(failures - 1)))
            : min(6.0, 0.3 * pow(2.0, Double(failures - 1)))
        let delay = base * Double.random(in: 0.8...1.2)
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self, self.networkAvailable else { return }
            self.connect()
        }
    }

    private func fail(_ message: String, _ cause: SpeechFailureCause) {
        endPause()
        hedgeTask?.cancel()
        isRunning = false
        tearDownPrimary(keepingAudio: false)
        dropStandby()
        side.forEach { closeSide($0) }
        clearCatchUpRetries()
        backlog.removeAll()
        status = .failed(message, cause)
    }

    /// `keepingAudio` puts audio the server hadn't finalized back in the
    /// backlog, ahead of what was held since, to send again on the next session.
    private func tearDownPrimary(keepingAudio: Bool) {
        guard let primary else { return }
        self.primary = nil
        primary.close()
        if keepingAudio, !primary.unconfirmed.isEmpty {
            debugLog("stream \(primary.stream.id) dropped; keeping \(primary.unconfirmed.count) unfinalized chunks")
            backlog = primary.unconfirmed + backlog
            trimBacklog()
        }
        primary.unconfirmed.removeAll()
        if primary.isReady || primary.hasSentAudio { dialect.sessionDidReset(primary.stream) }
    }

    // MARK: - Handover

    private func standbyBecameReady() {
        guard let primary, primary.isReady else {
            // The primary is down or still connecting; the standby takes over now.
            promoteStandby()
            return
        }
        if !dialect.isMidUtterance(on: primary.stream) {
            handOver()
            return
        }
        handoverTimer = Task { [weak self] in
            try? await Task.sleep(for: Self.handoverWait)
            guard !Task.isCancelled else { return }
            self?.handOver()
        }
    }

    /// Makes the standby the primary in place of one that failed or never opened.
    private func promoteStandby() {
        guard let standby else { return }
        self.standby = nil
        handoverTimer?.cancel()
        hedgeTask?.cancel()
        tearDownPrimary(keepingAudio: true)
        primary = standby
        if standby.isReady {
            debugLog("stream \(standby.stream.id) took over")
            primaryIsUp(standby)
        } else {
            status = .reconnecting
        }
    }

    /// Moves live audio to the standby and lets the old socket finish.
    private func handOver() {
        guard let standby, standby.isReady, let old = primary else { return }
        handoverTimer?.cancel()
        handoverTimer = nil
        self.standby = nil
        primary = standby
        side.append(old)
        // The old session finishes what it has; nothing is sent again from it.
        old.unconfirmed.removeAll()
        debugLog("handed over from stream \(old.stream.id) to \(standby.stream.id)")
        if let end = dialect.endOfAudioMessage { old.send(end) }
        Task { [weak self, weak old] in
            try? await Task.sleep(for: Self.drainDeadline)
            guard let self, let old, !old.isClosed else { return }
            self.closeSide(old)
        }
    }

    private func dropStandby() {
        handoverTimer?.cancel()
        handoverTimer = nil
        standby?.close()
        standby = nil
    }

    private func closeSide(_ connection: Connection) {
        side.removeAll { $0 === connection }
        guard !connection.isClosed else { return }
        debugLog("closed side stream \(connection.stream.id)")
        connection.close()
        dialect.sideStreamDidEnd(connection.stream)
        retryCatchUp(after: connection)
    }

    /// Retry unsent audio and the suffix the server has not finalized. A
    /// successful send only queues bytes; it does not acknowledge recognition.
    private func retryCatchUp(after failed: Connection) {
        guard failed.stream.isCatchUp, isRunning else { return }
        let replay = failed.unconfirmed + failed.replay
        failed.unconfirmed.removeAll()
        failed.replay.removeAll()
        guard !replay.isEmpty else { return }
        let delay = Duration.seconds(min(8, 1 << failed.attempt))
        guard ContinuousClock.now + delay < failed.deadline else {
            debugLog("catch-up stream \(failed.stream.id) gave up")
            return
        }
        catchUpRetries.append(CatchUpRetry(audio: replay, deadline: failed.deadline,
                                          readyAt: .now + delay, attempt: failed.attempt + 1))
        resumeCatchUpRetries()
    }

    private func clearCatchUpRetries() {
        catchUpRetryTask?.cancel()
        catchUpRetryTask = nil
        catchUpRetries.removeAll()
    }

    private func resumeCatchUpRetries() {
        catchUpRetryTask?.cancel()
        catchUpRetryTask = nil
        guard isRunning else { return }
        let now = ContinuousClock.now
        catchUpRetries.removeAll { $0.deadline <= now }
        if networkAvailable {
            let ready = catchUpRetries.filter { $0.readyAt <= now }
            catchUpRetries.removeAll { $0.readyAt <= now }
            for retry in ready {
                startCatchUp(retry.audio, deadline: retry.deadline, attempt: retry.attempt)
            }
        }
        // Offline jobs remain owned until restoration or expiry; a backoff
        // timer firing without a path must not consume their only retry.
        let wake = catchUpRetries.map {
            networkAvailable ? min($0.readyAt, $0.deadline) : $0.deadline
        }.min()
        guard let wake else { return }
        catchUpRetryTask = Task { [weak self] in
            try? await Task.sleep(until: wake)
            guard !Task.isCancelled, let self else { return }
            self.resumeCatchUpRetries()
        }
    }

    private func startCatchUp(_ speech: [Data], deadline: ContinuousClock.Instant, attempt: Int) {
        guard isRunning, networkAvailable, ContinuousClock.now < deadline else { return }
        let catchUp = makeConnection(isCatchUp: true)
        catchUp.replay = speech
        catchUp.deadline = deadline
        catchUp.attempt = attempt
        debugLog("\(speech.count) chunks of speech → catch-up stream \(catchUp.stream.id)")
        side.append(catchUp)
        open(catchUp)
        Task { [weak self, weak catchUp] in
            try? await Task.sleep(until: deadline)
            guard let self, let catchUp, !catchUp.isClosed else { return }
            self.closeSide(catchUp)
        }
    }

    // MARK: - Backlog

    private func flushBacklog(to connection: Connection) {
        let speech = Self.trimSilence(backlog)
        let held = backlog.count
        backlog.removeAll()
        let seconds = Double(speech.count) * MicCapture.chunkDuration

        if seconds > Self.catchUpThreshold, dialect.supportsSideStreams {
            debugLog("held \(held) chunks")
            startCatchUp(speech, deadline: .now + Self.catchUpDeadline, attempt: 0)
        } else {
            if held > 0 { debugLog("held \(held) chunks, replaying \(speech.count)") }
            speech.forEach { enqueueAudio($0, on: connection) }
        }
    }

    private func sendReplay(on connection: Connection) {
        connection.replay.forEach { enqueueAudio($0, on: connection) }
        connection.replay.removeAll()
        if let end = dialect.endOfAudioMessage { connection.send(end) }
    }

    private func enqueueAudio(_ chunk: Data, on connection: Connection) {
        connection.hasSentAudio = true
        if connection.awaitingReplySince == nil { connection.awaitingReplySince = .now }
        if dialect.reportsFinalizedAudio, connection.stream.isCatchUp || connection === primary {
            connection.unconfirmed.append(chunk)
            if connection.unconfirmed.count > Self.maxBacklog {
                let dropped = connection.unconfirmed.count - Self.maxBacklog
                connection.unconfirmedStart += connection.unconfirmed.prefix(dropped).reduce(0) { $0 + Self.duration(of: $1) }
                connection.unconfirmed.removeFirst(dropped)
            }
        }
        connection.send(dialect.audioMessage(chunk))
    }

    /// Lets go of audio the server has finalized.
    private func confirmAudio(on connection: Connection) {
        guard dialect.reportsFinalizedAudio, !connection.unconfirmed.isEmpty else { return }
        let finalized = dialect.finalizedAudio(on: connection.stream)
        var done = 0
        for chunk in connection.unconfirmed {
            let end = connection.unconfirmedStart + Self.duration(of: chunk)
            // Half a millisecond of slack for rounding in the server's count.
            guard end <= finalized + 0.0005 else { break }
            connection.unconfirmedStart = end
            done += 1
        }
        connection.unconfirmed.removeFirst(done)
    }

    private func trimBacklog() {
        if backlog.count > Self.maxBacklog {
            backlog.removeFirst(backlog.count - Self.maxBacklog)
        }
    }

    /// Length of a 16 kHz mono PCM16 chunk.
    private static func duration(of chunk: Data) -> TimeInterval {
        Double(chunk.count / 2) / MicCapture.sampleRate
    }

    /// Cuts silence out of held audio with an energy gate. Speech keeps
    /// 240 ms of padding on each side, and pauses inside speech are kept up
    /// to 800 ms, so endpoint detection still splits utterances.
    static func trimSilence(_ chunks: [Data]) -> [Data] {
        guard !chunks.isEmpty else { return [] }
        let levels = chunks.map(rms)
        // The quietest fifth of the backlog is taken as the noise floor.
        let floor = levels.sorted()[levels.count / 5]
        // About -45 dBFS at the least, so a silent backlog stays silent.
        let threshold = max(floor * 3, 0.0056)
        let speech = levels.map { $0 > threshold }
        guard speech.contains(true) else { return [] }

        let pad = 3, maxPause = 10
        var keep = Array(repeating: false, count: chunks.count)
        for i in speech.indices where speech[i] {
            for j in max(0, i - pad)...min(chunks.count - 1, i + pad) { keep[j] = true }
        }
        // Padding already gives a pause 2 × pad chunks, so add up to the rest.
        let last = keep.lastIndex(of: true)!
        var result: [Data] = []
        var pause = 0
        for i in keep.firstIndex(of: true)!...last {
            if keep[i] {
                pause = 0
                result.append(chunks[i])
            } else {
                pause += 1
                if pause <= maxPause - 2 * pad { result.append(chunks[i]) }
            }
        }
        return result
    }

    /// Root mean square of a PCM16 chunk, 0...1.
    private static func rms(_ chunk: Data) -> Float {
        chunk.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            guard !samples.isEmpty else { return 0 }
            var sum: Float = 0
            for sample in samples {
                let value = Float(sample) / Float(Int16.max)
                sum += value * value
            }
            return (sum / Float(samples.count)).squareRoot()
        }
    }

    private static func ping(_ socket: URLSessionWebSocketTask, timeout: Duration) async -> Bool {
        await withTaskGroup(of: Bool.self) { group in
            group.addTask {
                await withCheckedContinuation { continuation in
                    // URLSession can call this twice when the socket is
                    // cancelled with a ping in flight, so resume only once.
                    let resumed = OSAllocatedUnfairLock(initialState: false)
                    socket.sendPing { error in
                        guard !resumed.withLock({ done in defer { done = true }; return done }) else { return }
                        continuation.resume(returning: error == nil)
                    }
                }
            }
            group.addTask {
                try? await Task.sleep(for: timeout)
                return false
            }
            let first = await group.next() ?? false
            group.cancelAll()
            return first
        }
    }

    private static let log = Logger(subsystem: "hk.cautela.lively", category: "socket")

    private func debugLog(_ message: @autoclosure () -> String) {
        #if DEBUG
        let text = message()
        Self.log.debug("\(text, privacy: .public)")
        #endif
    }

    // MARK: - Simulated dropouts

    #if DEBUG
    private var isBlackholed: Bool {
        blackholeUntil.map { ContinuousClock.now < $0 } ?? false
    }

    /// `-LivelySlowConnect SECONDS` holds up each primary connection attempt,
    /// so a hedge races it.
    private func simulateSlowConnect() async {
        let delay = UserDefaults.standard.double(forKey: "LivelySlowConnect")
        guard delay > 0 else { return }
        debugLog("simulated slow connect for \(delay) s")
        try? await Task.sleep(for: .seconds(delay))
    }

    /// `-LivelyDropout "AT,FOR"` blackholes the network FOR seconds, starting
    /// AT seconds after listening starts. `-LivelyPathChange AT` reports a
    /// network interface change AT seconds in.
    private func scheduleSimulatedDropouts() {
        let defaults = UserDefaults.standard
        if let spec = defaults.string(forKey: "LivelyDropout") {
            let parts = spec.split(separator: ",").compactMap { Double($0) }
            if parts.count == 2 {
                Task { [weak self] in
                    try? await Task.sleep(for: .seconds(parts[0]))
                    guard let self, self.isRunning else { return }
                    self.debugLog("simulated dropout for \(parts[1]) s")
                    self.blackholeUntil = .now + .seconds(parts[1])
                }
            }
        }
        let pathChange = defaults.double(forKey: "LivelyPathChange")
        if pathChange > 0 {
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(pathChange))
                guard let self, self.isRunning else { return }
                self.debugLog("simulated path change")
                self.networkPathChanged()
            }
        }
    }
    #endif
}

/// Reports when each WebSocket's handshake completes, a round trip sooner
/// than a ping could come back.
nonisolated private final class OpenWatcher: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    private enum State {
        case pending
        case waiting(CheckedContinuation<Bool, Never>)
        case opened
        case closed
    }

    private let states = OSAllocatedUnfairLock(initialState: [Int: State]())

    /// Call before `resume()`, so an open that comes quickly isn't missed.
    func expect(_ task: URLSessionWebSocketTask) {
        states.withLock { $0[task.taskIdentifier] = .pending }
    }

    /// True once the handshake is done; false if it failed or took too long.
    func waitForOpen(_ task: URLSessionWebSocketTask, timeout: Duration) async -> Bool {
        let id = task.taskIdentifier
        let timer = Task { [weak self] in
            try? await Task.sleep(for: timeout)
            guard !Task.isCancelled else { return }
            self?.settle(id, opened: false)
        }
        defer { timer.cancel() }
        return await withCheckedContinuation { continuation in
            let result: Bool? = states.withLock { states in
                switch states[id] {
                case .pending:
                    states[id] = .waiting(continuation)
                    return nil
                case .opened:
                    states[id] = nil
                    return true
                case .closed, .waiting, nil:
                    states[id] = nil
                    return false
                }
            }
            if let result { continuation.resume(returning: result) }
        }
    }

    private func settle(_ id: Int, opened: Bool) {
        let waiter: CheckedContinuation<Bool, Never>? = states.withLock { states in
            switch states[id] {
            case .pending:
                states[id] = opened ? .opened : .closed
                return nil
            case .waiting(let continuation):
                states[id] = nil
                return continuation
            case .opened, .closed, nil:
                return nil
            }
        }
        waiter?.resume(returning: opened)
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        settle(webSocketTask.taskIdentifier, opened: true)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        settle(task.taskIdentifier, opened: false)
    }
}

extension URLSessionWebSocketTask.Message {
    /// Encodes a JSON object as a text frame.
    static func json(_ object: [String: Any]) -> Self {
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data()
        return .string(String(decoding: data, as: UTF8.self))
    }

    /// The text frame decoded as a JSON object.
    var jsonObject: [String: Any]? {
        let data: Data
        switch self {
        case .string(let text): data = Data(text.utf8)
        case .data(let bytes): data = bytes
        @unknown default: return nil
        }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
