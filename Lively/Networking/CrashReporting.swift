import Foundation
import CryptoKit

/// Anonymous, symbolication-ready frames from Lively's attributed crash thread.
nonisolated struct CrashSummary: Codable, Equatable {
    let id: String
    let day: Int
    let build: String
    let signal: Int
    let exception: Int
    let frames: [String]

    var details: Details?

    struct Details: Codable, Equatable {
        let termination: String?
        let exceptionCode: String?
        let osBuild: String?
        let stack: [String]

        init(reason: String?, code: NSNumber?, osVersion: String, stack: [String]) {
            // Keep only the OS namespace and numeric code. Some reasons include free-form descriptions.
            termination = reason.flatMap { text in
                guard let match = text.firstMatch(of: /^Namespace ([A-Z][A-Z0-9_]{0,31}), Code (0x[0-9a-fA-F]{1,16}|[0-9]{1,20})(?:$|[, ])/),
                      let value = match.2.hasPrefix("0x") ? UInt64(match.2.dropFirst(2), radix: 16) : UInt64(match.2)
                else { return nil }
                return "\(match.1) 0x\(String(value, radix: 16))"
            }
            exceptionCode = code.map { "0x" + String($0.uint64Value, radix: 16) }
            osBuild = osVersion.firstMatch(of: /\(([0-9]{2,3}[A-Z][0-9]{1,6}[a-z]?)\)/).map { String($0.1) }
            self.stack = stack
        }
    }

    static func attributedFrames(_ data: Data) -> (app: [String], stack: [String]) {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return ([], []) }
        let tree = object["callStackTree"] as? [String: Any] ?? object
        let threads = tree["callStacks"] as? [[String: Any]] ?? []
        var stack = Array((threads.first { $0["threadAttributed"] as? Bool == true }?["callStackRootFrames"] as? [[String: Any]] ?? []).reversed())
        var result: [String] = []
        var thread: [String] = []
        while (result.count < 5 || thread.count < 24), let frame = stack.popLast() {
            if let name = frame["binaryUUID"] as? String,
               let uuid = UUID(uuidString: name), let offset = frame["offsetIntoBinaryTextSegment"] as? UInt64 {
                let address = "\(uuid.uuidString.lowercased())+\(String(offset, radix: 16))"
                if thread.count < 24 { thread.append(address) }
                if result.count < 5, frame["binaryName"] as? String == "Lively" { result.append(address) }
            }
            stack.append(contentsOf: (frame["subFrames"] as? [[String: Any]] ?? []).reversed())
        }
        return (result, thread)
    }
}

#if os(iOS)
import MetricKit

final class CrashReporting: NSObject, MXMetricManagerSubscriber {
    static let shared = CrashReporting()
    private var started = false

    @MainActor func start() {
        guard !started, AppUsage.shared?.receivesDiagnostics == true else { return }
        started = true
        MXMetricManager.shared.add(self)
        guard let usage = AppUsage.shared, usage.needsCrashHistory else { return }
        Task {
            let reports = await Task.detached(priority: .utility) {
                Self.summaries(MXMetricManager.shared.pastDiagnosticPayloads)
            }.value
            usage.enqueueCrashes(reports, importedHistory: true)
        }
    }

    nonisolated func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let reports = Self.summaries(payloads)
        Task { @MainActor in AppUsage.shared?.enqueueCrashes(reports) }
    }

    nonisolated private static func summaries(_ payloads: [MXDiagnosticPayload]) -> [CrashSummary] {
        payloads.flatMap { payload in
            let day = Int(payload.timeStampEnd.timeIntervalSince1970 / 86_400)
            var occurrences: [String: Int] = [:]
            return (payload.crashDiagnostics ?? []).map { diagnostic in
                let frames = CrashSummary.attributedFrames(diagnostic.callStackTree.jsonRepresentation())
                let build = diagnostic.metaData.applicationBuildVersion
                let signal = diagnostic.signal?.intValue ?? 0
                let exception = diagnostic.exceptionType?.intValue ?? 0
                let key = [String(payload.timeStampBegin.timeIntervalSince1970), String(payload.timeStampEnd.timeIntervalSince1970),
                           build, String(signal), String(exception)] + frames.app
                let signature = key.joined(separator: "|")
                occurrences[signature, default: 0] += 1
                let digest = SHA256.hash(data: Data("\(signature)|\(occurrences[signature]!)".utf8))
                let id = digest.map { String(format: "%02x", $0) }.joined()
                return CrashSummary(id: id, day: day, build: build, signal: signal, exception: exception, frames: frames.app,
                                    details: .init(reason: diagnostic.terminationReason, code: diagnostic.exceptionCode,
                                                   osVersion: diagnostic.metaData.osVersion, stack: frames.stack))
            }
        }
    }
}
#endif
