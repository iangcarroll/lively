import Foundation

struct FreeAllowance: Decodable {
    let signed_out_minutes: Int
    let signed_in_minutes: Int
    let experiment: String?

    static var preview: FreeAllowance {
        #if DEBUG
        if let value = UserDefaults.standard.string(forKey: "LivelyPreviewFreeMinutes"), let minutes = Int(value), minutes > 0 {
            return FreeAllowance(signed_out_minutes: minutes, signed_in_minutes: 30, experiment: "preview")
        }
        #endif
        return FreeAllowance(signed_out_minutes: 5, signed_in_minutes: 30, experiment: nil)
    }

    func minutes(signedIn: Bool) -> Int {
        signedIn ? signed_in_minutes : signed_out_minutes
    }

    static func paywallText(for policy: FreeAllowance?, signedIn: Bool) -> String {
        guard let policy else { return String(localized: "Daily free translation time") }
        let minutes = policy.minutes(signedIn: signedIn)
        return String(localized: "Lively Cloud includes \(minutes) min of free live translation per day.")
    }

    var detail: String {
        if experiment != nil {
            let minutes = minutes(signedIn: Account.shared?.isSignedIn == true)
            return String(localized: "\(minutes) min of free time a day")
        }
        return String(localized: "\(signed_out_minutes) min signed out · \(signed_in_minutes) min signed in")
    }

    static func fetch(token: String?) async -> FreeAllowance? {
        guard let broker = SonioxKeyProvider.brokerURL else { return nil }
        var request = URLRequest(url: broker.appending(path: "v1/allowance"))
        request.httpMethod = "POST"
        request.timeoutInterval = 4
        request.setValue(SonioxKeyProvider.installID, forHTTPHeaderField: "Lively-Install-ID")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }
}
