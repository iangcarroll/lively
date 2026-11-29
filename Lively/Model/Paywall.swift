import Foundation

/// The broker returns an ordered offering. StoreKit remains authoritative for
/// price and eligibility. Without both products the existing paywall still works.
struct Paywall: Decodable {
    let experiment: String?
    let plans: [String]
    var reference: UUID? = nil

    static let control = Paywall(experiment: nil, plans: ["yearly", "monthly"])
    static let sandbox = Paywall(experiment: nil, plans: ["yearly_trial", "weekly"])
    static let catalog = ["yearly", "monthly", "yearly_trial", "weekly"]
    static let prefix = "hk.cautela.lively.pro."

    static func request(_ action: String, placement: String, reference: UUID? = nil, eligible: Bool = false, currency: String? = nil) async -> Data? {
        guard let broker = SonioxKeyProvider.brokerURL, let id = AppleAdsAttribution.shared.paywallID else { return nil }
        var request = URLRequest(url: broker.appending(path: "v1/paywall"))
        request.httpMethod = "POST"
        request.timeoutInterval = 3
        request.setValue(id.uuidString, forHTTPHeaderField: "Lively-Paywall-ID")
        #if os(iOS)
        request.setValue("ios", forHTTPHeaderField: "Lively-Platform")
        #else
        request.setValue("macos", forHTTPHeaderField: "Lively-Platform")
        #endif
        request.setValue(placement, forHTTPHeaderField: "Lively-Placement")
        request.setValue(currency, forHTTPHeaderField: "Lively-Store-Currency")
        request.setValue(eligible ? "1" : "0", forHTTPHeaderField: "Lively-Trial-Eligible")
        request.setValue(reference?.uuidString, forHTTPHeaderField: "Lively-Paywall-Reference")
        request.setValue(action, forHTTPHeaderField: "Lively-Paywall-Action")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else { return nil }
        return data
    }

    func resolve(_ catalog: [Pro.Offer]) -> ([Pro.Offer], Bool) {
        let available = Dictionary(uniqueKeysWithValues: catalog.map { ($0.id, $0) })
        func select(_ plans: [String]) -> [Pro.Offer] {
            plans.compactMap { id in
                guard var offer = available[Self.prefix + id] else { return nil }
                if !plans.contains("monthly") { offer.badge = nil }
                return offer
            }
        }
        let selected = select(plans)
        if plans.count == 2, Set(plans).count == plans.count,
           plans.allSatisfy(Self.catalog.contains), selected.count == plans.count {
            return (selected, experiment != nil)
        }
        return (select(Self.control.plans), false)
    }
}
