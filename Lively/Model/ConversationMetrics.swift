import Foundation

/// Shared only by lines created during one listening attempt. A delayed translation
/// still belongs to the attempt that produced its source.
@MainActor
final class ConversationMetrics {
    private let firstAttempt: Bool
    private let start: TimeInterval
    private let record: (AppUsage.Action, Int) -> Void
    private var firstDirection: Bool?
    private var reconnecting = false
    private var exchanged = false
    private var receivedReply = false

    init(firstAttempt: Bool = false, start: TimeInterval = ProcessInfo.processInfo.systemUptime,
         record: @escaping (AppUsage.Action, Int) -> Void = { AppUsage.shared?.action($0, amount: $1) }) {
        self.firstAttempt = firstAttempt
        self.start = start
        self.record = record
    }

    func displayed(now: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        if !receivedReply {
            receivedReply = true
            if firstAttempt { record(.firstAttemptReply, 1) }
            record(.firstReply, 1)
            record(.firstReplyMs, Int(min(86_400, max(0, now - start)) * 1000))
        }
    }

    func connection(_ status: SpeechEngineStatus) {
        switch status {
        case .reconnecting where !reconnecting:
            reconnecting = true
            record(.reconnect, 1)
        case .live where reconnecting:
            reconnecting = false
            record(.recovered, 1)
        default:
            break
        }
    }

    func translated(towardListener: Bool?) {
        guard let towardListener, !exchanged else { return }
        if let firstDirection, towardListener != firstDirection {
            exchanged = true
            if firstAttempt { record(.firstAttemptExchange, 1) }
            record(.exchange, 1)
        } else {
            firstDirection = towardListener
        }
    }
}
