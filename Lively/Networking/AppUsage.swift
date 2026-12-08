import Foundation

/// Installation-local daily totals. Save each transition before trying the network:
/// an app can be suspended during the close request, then replay it on its next open.
@MainActor
final class AppUsage {
    static let shared = makeShared()

    private static func makeShared() -> AppUsage? {
        #if DEBUG
        return nil
        #else
        guard let broker = SonioxKeyProvider.brokerURL, !UserDefaults.standard.bool(forKey: "LivelyDemo") else { return nil }
        let session = URLSession(configuration: .ephemeral)
        #if os(iOS)
        let build = Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? nil : Bundle.main.infoDictionary?["CFBundleVersion"] as? String
        #else
        let build: String? = nil
        #endif
        return AppUsage(directory: URL.applicationSupportDirectory.appending(path: "AppUsage"), broker: broker, productBuild: build, productID: { AppleAdsAttribution.shared.paywallID }) { request in
            let (_, response) = try await session.data(for: request, delegate: nil)
            guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            return http.statusCode
        }
        #endif
    }

    struct Day: Codable, Equatable {
        let day: Int
        var opens = 0
        var closes = 0
        var seconds = 0
    }

    enum Action: String {
        case open, onboarding, settings, languages, address, typed, mic, listening
        case turnOnline, turnOffline, turnTyped, exchange, firstReply, firstReplyMs, firstAttemptReply, firstAttemptExchange
        case reconnect, recovered, fallback, micDenied, micFailed, credentials, translationFailed
        case paywallSettings, paywallLimit, offers, unavailable, checkout, canceled, pending, purchaseFailed, restore
    }

    enum Mode: String { case app, online, offline }

    struct ProductDay: Codable, Equatable {
        let day: Int
        let build: String
        let mode: String
        let cohort: Int
        let onboarded: Bool
        var counts: [String: Int] = [:]
    }

    private struct Store: Codable {
        var id = UUID()
        var days: [Int: Day] = [:]
        var pending: Set<Int> = []
        // Optional so older installations can keep their existing usage queue.
        var cohort: Int?
        var onboarded: Bool?
        var attemptedConversation: Bool?
        var product: [String: ProductDay]?
        var dirtyProduct: Set<String>?
        var crashes: [String: CrashSummary]?
        var importedCrashHistory: Bool?
    }

    private struct Batch: Encodable {
        let platform: String
        let days: [Day]
    }

    private let directory: URL
    private let broker: URL
    private let send: (URLRequest) async throws -> Int
    private let now: () -> Date
    private let uptime: () -> TimeInterval
    private let productBuild: String?
    private let productID: () -> UUID?
    private var cached: Store?
    private var started: TimeInterval?
    private var timer: Task<Void, Never>?
    private var syncing = false
    private var actionUpload: Task<Void, Never>?

    init(directory: URL, broker: URL, now: @escaping () -> Date = { .now },
         uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
         productBuild: String? = nil, productID: @escaping () -> UUID? = { nil },
         send: @escaping (URLRequest) async throws -> Int) {
        self.productBuild = productBuild
        self.productID = productID
        self.directory = directory
        self.broker = broker
        self.now = now
        self.uptime = uptime
        self.send = send
    }

    func foreground(_ active: Bool) {
        guard active != (started != nil) else { return }
        if active { action(.open) }
        let timestamp = uptime()
        let elapsed = started.map { max(0, Int(timestamp - $0)) }
        started = active ? timestamp : nil
        record { day in
            if let elapsed {
                day.closes += 1
                day.seconds += min(elapsed, 30 * 86_400)
            } else {
                day.opens += 1
            }
        }

        timer?.cancel()
        if active {
            timer = Task { [weak self] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(60)) } catch { return }
                    guard let self else { return }
                    self.tick()
                }
            }
        }
        Task { await sync() }
    }

    // A session can span UTC midnight without another lifecycle transition.
    func tick() {
        guard started != nil else { return }
        record { _ in }
        Task { await sync() }
    }

    private var file: URL { directory.appending(path: "days.json") }

    private func read() throws -> Store {
        if let cached { return cached }
        let store: Store
        do {
            store = try JSONDecoder().decode(Store.self, from: Data(contentsOf: file))
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            var folder = directory
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
            store = Store()
        }
        cached = store
        return store
    }

    private func save(_ store: Store) throws {
        try JSONEncoder().encode(store).write(to: file, options: .atomic)
        cached = store
    }

    private func record(_ update: (inout Day) -> Void) {
        guard var store = try? read() else { return }
        let today = Int(now().timeIntervalSince1970 / 86_400)
        var row = store.days[today] ?? Day(day: today)
        update(&row)
        guard store.days[today] != row else { return }
        store.days = store.days.filter { (today - 29...today).contains($0.key) }
        store.days[today] = row
        store.pending.formIntersection(store.days.keys)
        store.pending.insert(today)
        try? save(store)
    }

    func action(_ action: Action, amount: Int = 1, mode: Mode = .app) {
        _ = recordAction(action.rawValue, amount: amount, mode: mode)
    }

    func speechStopped(_ cause: SpeechFailureCause, mode: Mode) {
        _ = recordAction(cause.rawValue, amount: 1, mode: mode)
    }

    func beginConversation(mode: Mode) -> Bool {
        recordAction(Action.mic.rawValue, amount: 1, mode: mode)
    }

    private func recordAction(_ action: String, amount: Int, mode: Mode) -> Bool {
        guard let build = productBuild, var store = try? read() else { return false }
        let firstAttempt = action == Action.mic.rawValue && store.attemptedConversation != true
        if firstAttempt { store.attemptedConversation = true }
        let today = Int(now().timeIntervalSince1970 / 86_400)
        let key = "\(today):\(build):\(mode.rawValue)"
        // The clock may have been set ahead when the app was first opened.
        let cohort = min(store.cohort ?? today, today)
        let onboarded = store.onboarded ?? UserDefaults.standard.bool(forKey: "onboardingDone")
        store.cohort = cohort
        store.onboarded = onboarded
        var rows = store.product ?? [:]
        var row = rows[key] ?? ProductDay(day: today, build: build, mode: mode.rawValue, cohort: cohort, onboarded: onboarded)
        let limit = action == Action.firstReplyMs.rawValue ? 86_400_000 : 100_000
        row.counts[action] = min(limit, row.counts[action, default: 0] + amount)
        rows = rows.filter { (today - 29...today).contains($0.value.day) }
        rows[key] = row
        store.product = rows
        store.dirtyProduct = (store.dirtyProduct ?? []).intersection(rows.keys).union([key])
        do { try save(store) } catch { return false }
        if actionUpload == nil {
            actionUpload = Task { [weak self] in
                try? await Task.sleep(for: .seconds(5))
                self?.actionUpload = nil
                await self?.sync()
            }
        }
        return firstAttempt
    }

    var receivesDiagnostics: Bool { productBuild != nil }

    var needsCrashHistory: Bool { (try? read().importedCrashHistory) != true }

    func enqueueCrashes(_ summaries: [CrashSummary], importedHistory: Bool = false) {
        guard productBuild != nil, importedHistory || !summaries.isEmpty, var store = try? read() else { return }
        var pending = store.crashes ?? [:]
        let today = Int(now().timeIntervalSince1970 / 86_400)
        pending = pending.filter { $0.value.day >= today - 29 }
        for crash in summaries where crash.day >= today - 29 { pending[crash.id] = crash }
        store.crashes = pending
        if importedHistory { store.importedCrashHistory = true }
        do { try save(store) } catch { return }
        Task { await sync() }
    }

    private func upload<T: Encodable>(_ value: T, path: String, header: String, id: UUID) async throws -> Int {
        var request = URLRequest(url: broker.appending(path: path))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(id.uuidString, forHTTPHeaderField: header)
        request.httpBody = try JSONEncoder().encode(value)
        return try await send(request)
    }

    private func isFinal(_ status: Int) -> Bool {
        // A permanently invalid item must not block the rest of the local queue.
        // Leave rate limits, outages, and endpoint rollout failures pending.
        return status == 204 || status == 400 || status == 413 || status == 422
    }

    private func syncProduct() async throws {
        var deferred: Set<String> = []
        while let store = try? read(), let key = store.dirtyProduct?.subtracting(deferred).sorted().first,
              let row = store.product?[key], let id = productID() {
            var status = try await upload(row, path: "v1/ios-metrics", header: "Lively-Paywall-ID", id: id)
            if status == 400 {
                // A broker from before speech causes rejects the whole batch on an unknown key.
                // Deliver the counters it understands and retain the original row for replay.
                var compatible = row
                compatible.counts = row.counts.filter { Action(rawValue: $0.key) != nil || $0.key == SpeechFailureCause.unspecified.rawValue }
                if compatible.counts.count < row.counts.count {
                    if compatible.counts.isEmpty {
                        deferred.insert(key)
                        continue
                    }
                    status = try await upload(compatible, path: "v1/ios-metrics", header: "Lively-Paywall-ID", id: id)
                    if status == 204 {
                        deferred.insert(key)
                        continue
                    }
                }
            }
            guard isFinal(status) else { return }
            var latest = try read()
            if latest.product?[key] == row { latest.dirtyProduct?.remove(key) }
            try save(latest)
        }
    }

    private func syncCrashes() async throws {
        while let store = try? read(), let crash = store.crashes?.values.first {
            let status = try await upload(crash, path: "v1/ios-crashes", header: "Lively-Usage-ID", id: store.id)
            guard isFinal(status) else { return }
            var latest = try read()
            if latest.crashes?[crash.id] == crash { latest.crashes?.removeValue(forKey: crash.id) }
            try save(latest)
        }
    }

    func sync() async {
        guard !syncing else { return }
        syncing = true
        defer { syncing = false }
        try? await syncCrashes()
        try? await syncProduct()
        #if os(macOS)
        let platform = "macos"
        #else
        let platform = "ios"
        #endif
        do {
            while true {
                let store = try read()
                let days = store.pending.sorted().compactMap { store.days[$0] }
                guard !days.isEmpty else { return }
                var request = URLRequest(url: broker.appending(path: "v1/app-usage"))
                request.httpMethod = "POST"
                request.timeoutInterval = 10
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.setValue(store.id.uuidString, forHTTPHeaderField: "Lively-Usage-ID")
                request.httpBody = try JSONEncoder().encode(Batch(platform: platform, days: days))
                guard try await send(request) == 204 else { return }
                // A close or the next open may have arrived during the upload.
                var latest = try read()
                guard latest.id == store.id else { return }
                for row in days where latest.days[row.day] == row { latest.pending.remove(row.day) }
                try save(latest)
            }
        } catch { /* Leave pending totals on disk for the next foreground retry. */ }
    }
}
