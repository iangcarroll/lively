import Foundation
import Testing
@testable import Lively

@MainActor
struct AppUsageTests {
    private struct Batch: Decodable {
        let platform: String
        let days: [AppUsage.Day]
    }

    @Test func offlineSessionCrossesMidnightAndSurvivesRelaunch() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let broker = URL(string: "https://report.example")!
        let day = Int(Date.now.timeIntervalSince1970 / 86_400)
        var now = Date(timeIntervalSince1970: Double((day + 1) * 86_400 - 15))
        var elapsed = 100.0
        var failed: [URLRequest] = []
        let client = AppUsage(directory: folder, broker: broker, now: { now }, uptime: { elapsed }) { request in
            failed.append(request)
            throw URLError(.notConnectedToInternet)
        }
        client.foreground(false)
        client.foreground(true)
        client.foreground(true)
        await client.sync()
        now.addTimeInterval(30)
        elapsed += 30
        client.tick()
        await client.sync()
        let mid = try JSONDecoder().decode(Batch.self, from: #require(failed.last?.httpBody))
        #expect(mid.days.last == AppUsage.Day(day: day + 1))
        client.foreground(false)
        client.foreground(false)
        await client.sync()

        var uploaded: [URLRequest] = []
        let next = AppUsage(directory: folder, broker: broker, now: { now }, uptime: { elapsed }) {
            uploaded.append($0)
            return 204
        }
        await next.sync()
        await next.sync()
        #expect(uploaded.count == 1)
        let request = try #require(uploaded.first)
        #expect(request.url?.path == "/v1/app-usage")
        let id = try #require(request.value(forHTTPHeaderField: "Lively-Usage-ID"))
        #expect(UUID(uuidString: id) != nil && failed.first?.value(forHTTPHeaderField: "Lively-Usage-ID") == id)
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
        let actual = try JSONDecoder().decode(Batch.self, from: #require(request.httpBody))
        #expect(actual.days == [AppUsage.Day(day: day, opens: 1), AppUsage.Day(day: day + 1, closes: 1, seconds: 30)])
    }

    @Test func closeDuringUploadIsSentBeforeAcknowledgingTheDay() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        var client: AppUsage!
        var batches: [Batch] = []
        client = AppUsage(directory: folder, broker: URL(string: "https://report.example")!) { request in
            batches.append(try JSONDecoder().decode(Batch.self, from: #require(request.httpBody)))
            if batches.count == 1 { client.foreground(false) }
            return 204
        }
        client.foreground(true)
        await client.sync()
        await client.sync()
        #expect(batches.map { $0.days[0].closes } == [0, 1])
        #expect(batches.allSatisfy { $0.days[0].opens == 1 })
    }
}

@MainActor
struct ProductMetricsTests {
    @Test func firstReplyAndTwoWayExchangeAreCountedOncePerListeningAttempt() {
        var recorded: [AppUsage.Action: Int] = [:]
        let session = ConversationMetrics(firstAttempt: true, start: 10) { recorded[$0, default: 0] += $1 }
        session.displayed(now: 11.25)
        session.displayed(now: 12)
        for direction in [false, false, true, false] { session.translated(towardListener: direction) }
        #expect(recorded == [.firstReply: 1, .firstReplyMs: 1250, .exchange: 1, .firstAttemptReply: 1, .firstAttemptExchange: 1])
    }

    @Test func reconnectsAreCountedPerInterruptionAcrossIntermediateStates() {
        var recorded: [AppUsage.Action: Int] = [:]
        let session = ConversationMetrics { recorded[$0, default: 0] += $1 }
        for state: SpeechEngineStatus in [.connecting, .live, .reconnecting, .connecting, .reconnecting, .live, .live, .reconnecting] {
            session.connection(state)
        }
        #expect(recorded == [.reconnect: 2, .recovered: 1])
    }

    @Test func queuedActionsSurviveOfflineRelaunchAndKeepTheOriginalBuild() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let install = UUID(), broker = URL(string: "https://example.test")!
        let offline = AppUsage(directory: folder, broker: broker, productBuild: "12", productID: { install }) { _ in 503 }
        offline.foreground(true)
        #expect(offline.beginConversation(mode: .app))
        offline.action(.settings)
        offline.action(.turnOnline)
        await offline.sync()
        var rows: [AppUsage.ProductDay] = []
        let next = AppUsage(directory: folder, broker: broker, productBuild: "13", productID: { install }) { request in
            if request.url?.lastPathComponent == "ios-metrics" {
                #expect(request.value(forHTTPHeaderField: "Lively-Paywall-ID") == install.uuidString)
                rows.append(try JSONDecoder().decode(AppUsage.ProductDay.self, from: #require(request.httpBody)))
            }
            return 204
        }
        #expect(!next.beginConversation(mode: .app))
        next.action(.checkout)
        await next.sync()
        await next.sync()
        #expect(rows.map(\.build) == ["12","13"])
        #expect(rows.map(\.cohort).allSatisfy { $0 == rows.first?.day })
        #expect(rows.first?.counts == ["open":1,"mic":1,"settings":1,"turnOnline":1])
        #expect(rows.last?.counts == ["mic":1,"checkout":1])
    }

    @Test func olderBrokerAcceptsKnownCountersAndNewBrokerRecoversSpeechCauses() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let broker = URL(string: "https://report.example")!, install = UUID()
        var accepted: [String: [String: Int]] = [:]
        let old = AppUsage(directory: folder, broker: broker, productBuild: "12", productID: { install }) { request in
            let row = try JSONDecoder().decode(AppUsage.ProductDay.self, from: #require(request.httpBody))
            if row.counts["speechFreeLimit"] != nil || row.counts["speechOnDevice"] != nil { return 400 }
            #expect(!row.counts.isEmpty)
            accepted[row.mode] = row.counts
            return 204
        }
        old.action(.settings)
        old.speechStopped(.freeLimit, mode: .app)
        old.speechStopped(.onDevice, mode: .offline)
        old.action(.turnOnline, mode: .online)
        await old.sync()
        #expect(accepted == ["app": ["settings": 1], "online": ["turnOnline": 1]])

        var replayed: [AppUsage.ProductDay] = []
        let upgraded = AppUsage(directory: folder, broker: broker, productBuild: "13", productID: { install }) { request in
            replayed.append(try JSONDecoder().decode(AppUsage.ProductDay.self, from: #require(request.httpBody)))
            return 204
        }
        await upgraded.sync()
        await upgraded.sync()
        #expect(replayed.map(\.mode) == ["app", "offline"])
        #expect(replayed.map(\.counts) == [["settings": 1, "speechFreeLimit": 1], ["speechOnDevice": 1]])
    }

    @Test(arguments: [400, 413, 422, 429, 503])
    func rejectedCompatibleCountersHonorBrokerStatus(_ status: Int) async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let broker = URL(string: "https://report.example")!, install = UUID()
        var attempted: [String] = []
        let old = AppUsage(directory: folder, broker: broker, productBuild: "12", productID: { install }) { request in
            let row = try JSONDecoder().decode(AppUsage.ProductDay.self, from: #require(request.httpBody))
            attempted.append(row.mode)
            if row.counts["speechFreeLimit"] != nil { return 400 }
            return row.mode == "app" ? status : 204
        }
        old.action(.settings)
        old.speechStopped(.freeLimit, mode: .app)
        old.action(.turnOnline, mode: .online)
        await old.sync()
        let retry = status == 429 || status == 503
        #expect(attempted == (retry ? ["app", "app"] : ["app", "app", "online"]))

        var recovered: [String] = []
        let next = AppUsage(directory: folder, broker: broker, productBuild: "12", productID: { install }) { request in
            let row = try JSONDecoder().decode(AppUsage.ProductDay.self, from: #require(request.httpBody))
            recovered.append(row.mode)
            return 204
        }
        await next.sync()
        #expect(recovered == (retry ? ["app", "online"] : []))
    }

    @Test func lateFinalTranslationCountsOnceAcrossRepeatedSpeechUpdates() throws {
        let store = ConversationStore()
        var segment = SpeechSegment(id: 1, source: "Hello", translation: "", stableTranslation: "",
                                    language: .english, isClosed: false)
        store.handle(.segment(segment))
        let line = try #require(store.utterances.first)
        var replies = 0
        line.metricsSession = ConversationMetrics { action, amount in
            if action == .firstReply { replies += amount }
        }
        segment.translation = "Bon"
        store.handle(.segment(segment))
        #expect(replies == 0)
        segment.translation = ""
        segment.isClosed = true
        store.handle(.segment(segment))
        #expect(replies == 0)
        #expect(!line.countedTranslation)
        segment.translation = "Bonjour"
        store.handle(.segment(segment))
        store.handle(.segment(segment))
        #expect(store.utterances.count == 1)
        #expect(line.countedTranslation && replies == 1)
    }

    @Test func crashSurvivesOfflineRelaunchWithoutDuplicateUploads() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let broker = URL(string: "https://report.example")!
        let day = Int(Date.now.timeIntervalSince1970 / 86_400)
        let crash = CrashSummary(id: UUID().uuidString, day: day, build: "12", signal: 11, exception: 1, frames: [],
                                 details: .init(reason: "Namespace SIGNAL, Code 9", code: 0, osVersion: "", stack: []))
        let offline = AppUsage(directory: folder, broker: broker, productBuild: "12") { _ in 503 }
        offline.enqueueCrashes([crash, crash], importedHistory: true)
        #expect(!offline.needsCrashHistory)
        await offline.sync()
        var sent: [CrashSummary] = []
        let upgraded = AppUsage(directory: folder, broker: broker, productBuild: "13") { request in
            #expect(request.url?.path == "/v1/ios-crashes")
            #expect(UUID(uuidString: request.value(forHTTPHeaderField: "Lively-Usage-ID") ?? "") != nil)
            sent.append(try JSONDecoder().decode(CrashSummary.self, from: #require(request.httpBody)))
            return 204
        }
        await upgraded.sync()
        await upgraded.sync()
        #expect(sent == [crash])
        #expect(!upgraded.needsCrashHistory)
    }

    @Test func clockCorrectionAndRejectedItemsDoNotBlockLaterUploads() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let broker = URL(string: "https://report.example")!, install = UUID()
        let today = Int(Date.now.timeIntervalSince1970 / 86_400)
        var date = Date(timeIntervalSince1970: Double(today + 10) * 86_400)
        let offline = AppUsage(directory: folder, broker: broker, now: { date }, productBuild: "12", productID: { install }) { _ in 503 }
        offline.action(.open)
        date = Date(timeIntervalSince1970: Double(today - 1) * 86_400)
        offline.action(.open)
        date.addTimeInterval(86_400)
        offline.action(.settings)
        let reports = ["old", "valid"].map { CrashSummary(id: $0, day: today, build: "12", signal: 11, exception: 1, frames: []) }
        offline.enqueueCrashes(reports)
        await offline.sync()

        var days: [AppUsage.ProductDay] = []
        var crashIDs: [String] = []
        let client = AppUsage(directory: folder, broker: broker, now: { date }, productBuild: "13", productID: { install }) { request in
            let body = try #require(request.httpBody)
            if request.url?.lastPathComponent == "ios-crashes" {
                let report = try JSONDecoder().decode(CrashSummary.self, from: body)
                crashIDs.append(report.id)
                return report.id == "old" ? 400 : 204
            }
            let row = try JSONDecoder().decode(AppUsage.ProductDay.self, from: body)
            days.append(row)
            return row.day < today ? 400 : 204
        }
        await client.sync()
        await client.sync()
        #expect(days.map(\.day) == [today - 1, today])
        #expect(days.allSatisfy { $0.cohort == today - 1 })
        #expect(crashIDs.sorted() == ["old", "valid"])
    }

    @Test func crashDetailsKeepSystemCodesAndDiscardDescriptions() {
        let details = CrashSummary.Details(reason: "Namespace FRONTBOARD, Code 0x8BADF00D, private description",
                                           code: 9, osVersion: "iPhone OS 27.0 (24A5430a)", stack: [])
        #expect(details.termination == "FRONTBOARD 0x8badf00d")
        #expect(details.exceptionCode == "0x9" && details.osBuild == "24A5430a")
        #expect(CrashSummary.Details(reason: "private text", code: nil, osVersion: "", stack: []).termination == nil)
    }

    @Test func crashFramesContainOnlyAttributedAppOffsets() throws {
        let uuid = UUID().uuidString
        let app: [String:Any] = ["binaryName":"Lively","binaryUUID":uuid,"offsetIntoBinaryTextSegment":258,"address":987]
        let system = UUID().uuidString
        let os: [String:Any] = ["binaryName":"libsystem","binaryUUID":system,"offsetIntoBinaryTextSegment":4,"subFrames":[app]]
        let tree: [String:Any] = ["callStacks":[["threadAttributed":false,"callStackRootFrames":[app]],
                                               ["threadAttributed":true,"callStackRootFrames":[os]]]]
        let frames = CrashSummary.attributedFrames(try JSONSerialization.data(withJSONObject:tree))
        #expect(frames.app == [uuid.lowercased()+"+102"])
        #expect(frames.stack == [system.lowercased()+"+4"] + frames.app)
    }
}
