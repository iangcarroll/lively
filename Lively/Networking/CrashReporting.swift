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

    static func appFrames(_ data: Data) -> [String] {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        let tree = object["callStackTree"] as? [String: Any] ?? object
        let threads = tree["callStacks"] as? [[String: Any]] ?? []
        var stack = Array((threads.first { $0["threadAttributed"] as? Bool == true }?["callStackRootFrames"] as? [[String: Any]] ?? []).reversed())
        var result: [String] = []
        while let frame = stack.popLast(), result.count < 5 {
            if frame["binaryName"] as? String == "Lively", let name = frame["binaryUUID"] as? String,
               let uuid = UUID(uuidString: name), let offset = frame["offsetIntoBinaryTextSegment"] as? UInt64 {
                result.append("\(uuid.uuidString.lowercased())+\(String(offset, radix: 16))")
            }
            stack.append(contentsOf: (frame["subFrames"] as? [[String: Any]] ?? []).reversed())
        }
        return result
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
    }

    nonisolated func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            let day = Int(payload.timeStampEnd.timeIntervalSince1970 / 86_400)
            var occurrences: [String: Int] = [:]
            let summaries = (payload.crashDiagnostics ?? []).map { diagnostic in
                let frames = CrashSummary.appFrames(diagnostic.callStackTree.jsonRepresentation())
                let build = diagnostic.metaData.applicationBuildVersion
                let signal = diagnostic.signal?.intValue ?? 0
                let exception = diagnostic.exceptionType?.intValue ?? 0
                let key = [String(payload.timeStampBegin.timeIntervalSince1970), String(payload.timeStampEnd.timeIntervalSince1970),
                           build, String(signal), String(exception)] + frames
                let signature = key.joined(separator: "|")
                occurrences[signature, default: 0] += 1
                let digest = SHA256.hash(data: Data("\(signature)|\(occurrences[signature]!)".utf8))
                let id = digest.map { String(format: "%02x", $0) }.joined()
                return CrashSummary(id: id, day: day, build: build, signal: signal, exception: exception, frames: frames)
            }
            Task { @MainActor in AppUsage.shared?.enqueueCrashes(summaries) }
        }
    }
}
#endif
