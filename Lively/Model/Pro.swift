import Foundation
import Observation
import StoreKit

/// Lively Pro: a bigger daily translation allowance, from an App Store
/// subscription or, for some accounts, for free (`Account.hasFreePro`).
///
/// The broker decides what each key allows (`Server/key-broker/src/appstore.ts`).
/// The app sends it the current subscription's signed transaction, which
/// StoreKit keeps current across renewals, restores and other devices.
@Observable
final class Pro {
    static let shared = Pro()

    /// The subscription group's supported products. They must match the
    /// broker's `APP_STORE_PRODUCT_IDS`.
    static let productIDs = Paywall.catalog.map { Paywall.prefix + $0 }

    /// The active subscription, if there is one.
    private(set) var subscription: StoreKit.Transaction?
    /// Its JWS, sent to the broker as `Lively-Subscription`.
    @ObservationIgnored private(set) var signedTransaction: String?
    /// Set when a free day's allowance runs out, so the app can offer Pro.
    var freeLimitReached = false

    private var allowance: FreeAllowance?
    private var allowanceToken: String?
    private var currentAllowance: FreeAllowance? {
        if Self.isDemo { return .preview }
        return allowanceToken == Account.shared?.token ? allowance : nil
    }

    var allowanceDetail: String {
        currentAllowance?.detail ?? String(localized: "Daily free translation time")
    }

    var paywallAllowance: String {
        let signedIn = Self.isDemo ? Account.shared?.isSignedIn == true : Account.shared?.token != nil
        return FreeAllowance.paywallText(for: currentAllowance, signedIn: signedIn)
    }

    func reachedListeningLimit(_ policy: FreeAllowance?, token: String?) {
        guard Account.shared?.token == token else { return }
        if let policy { receivedAllowance(policy, token: token) }
        freeLimitReached = true
    }

    func receivedAllowance(_ policy: FreeAllowance, token: String?) {
        guard token == Account.shared?.token else { return }
        allowance = policy
        allowanceToken = token
    }

    func refreshAllowance() async {
        guard !Self.isDemo else { return }
        let token = Account.shared?.token
        if let updated = await FreeAllowance.fetch(token: token) { receivedAllowance(updated, token: token) }
    }

    /// One way to pay, as the store shows it.
    struct Offer: Identifiable {
        let id: String
        let title: String
        let price: String
        let period: String
        /// What the yearly plan saves against twelve months, e.g. "Save 33%".
        var badge: String?
        let product: Product?
        var freeWeek = false
    }

    enum StoreState {
        case loading
        case ready([Offer], reference: UUID?)
        case unavailable(String)
    }

    /// A demo-mode purchase, so screenshots can show the subscribed state.
    private var demoSubscribed = false

    var isSubscribed: Bool { subscription != nil || demoSubscribed }
    var isPro: Bool { isSubscribed || Account.shared?.hasFreePro == true }

    @ObservationIgnored private var updates: Task<Void, Never>?

    private init() {}

    /// Follows purchases, renewals, refunds and purchases made on other
    /// devices. Call once at launch.
    func start() {
        guard updates == nil else { return }
        updates = Task { [weak self] in
            for await update in StoreKit.Transaction.updates {
                if case .verified(let transaction) = update { await transaction.finish() }
                await self?.refresh()
            }
        }
        Task { await refresh() }
    }

    /// Reads the current entitlement from StoreKit.
    func refresh() async {
        var newest: (transaction: StoreKit.Transaction, jws: String)?
        for await entitlement in StoreKit.Transaction.currentEntitlements {
            guard case .verified(let transaction) = entitlement,
                  Self.productIDs.contains(transaction.productID),
                  transaction.revocationDate == nil,
                  transaction.expirationDate.map({ $0 > .now }) ?? false
            else { continue }
            if newest.map({ transaction.expirationDate! > $0.transaction.expirationDate! }) ?? true {
                newest = (transaction, entitlement.jwsRepresentation)
            }
        }
        let changed = newest?.jws != signedTransaction
        subscription = newest?.transaction
        signedTransaction = newest?.jws
        if isSubscribed { freeLimitReached = false }
        // A spare key minted on the old plan carries the old plan's limits.
        if changed { SonioxKeyProvider.shared?.dropSpare() }
    }

    /// Reads the plans and their prices from the App Store.
    func loadOffers(placement: String) async -> StoreState {
        var assignment = Paywall.control
        let catalog: [Offer]
        if Self.isDemo {
            catalog = Self.demoOffers.map { original in
                var offer = original
                if UserDefaults.standard.bool(forKey: "LivelyTrialUsed") { offer.freeWeek = false }
                return offer
            }
            let preview = UserDefaults.standard.string(forKey: "LivelyPaywall")
            let plans = preview == "C" ? ["yearly_trial", "weekly"] : ["yearly_trial", "monthly"]
            if preview == "B" || preview == "C" { assignment = Paywall(experiment: "plans-v1", plans: plans) }
        } else {
            do {
                catalog = await Self.offers(try await Product.products(for: Self.productIDs))
            } catch {
                return .unavailable(String(localized: "Couldn't reach the App Store. Check your connection and try again."))
            }
            if catalog.count == Self.productIDs.count, !isPro,
               case .verified(let app) = try? await AppTransaction.shared {
                if app.environment == .sandbox {
                    // TestFlight and App Review can purchase both new products without joining a live experiment.
                    assignment = Paywall.sandbox
                } else if app.environment == .production,
                          let data = await Paywall.request("assign", placement: placement, eligible: catalog.contains(where: \.freeWeek),
                                                           currency: catalog.first?.product?.priceFormatStyle.currencyCode),
                          let remote = try? JSONDecoder().decode(Paywall.self, from: data) {
                    assignment = remote
                }
            }
        }
        let (offers, enrolled) = assignment.resolve(catalog)
        let reference = enrolled && !Self.isDemo ? assignment.reference : nil
        if let reference {
            Task { _ = await Paywall.request("received", placement: placement, reference: reference) }
        }
        return offers.isEmpty
            ? .unavailable(String(localized: "Lively Pro isn't available from the App Store on this device yet."))
            : .ready(offers, reference: reference)
    }

    /// Records a finished purchase. In demo mode, which has no store, any
    /// purchase succeeds.
    func didBuy(_ offer: Offer, transaction: StoreKit.Transaction?) async {
        if Self.isDemo {
            demoSubscribed = true
            freeLimitReached = false
            return
        }
        await transaction?.finish()
        await refresh()
    }

    /// Asks the App Store again for what this Apple Account owns.
    func restore() async {
        try? await AppStore.sync()
        await refresh()
    }

    static func offers(_ products: [Product]) async -> [Offer] {
        let monthly = products.first { $0.id == Paywall.prefix + "monthly" }?.price
        var offers: [Offer] = []
        for product in products {
            guard let subscription = product.subscription else { continue }
            let title: String, period: String
            switch (subscription.subscriptionPeriod.unit, subscription.subscriptionPeriod.value) {
            case (.year, 1): title = String(localized: "Yearly"); period = String(localized: "year")
            case (.month, 1): title = String(localized: "Monthly"); period = String(localized: "month")
            case (.week, 1), (.day, 7): title = String(localized: "Weekly"); period = String(localized: "week")
            default: continue
            }
            var trial = false
            if let intro = subscription.introductoryOffer, await subscription.isEligibleForIntroOffer {
                guard product.id == Paywall.prefix + "yearly_trial", intro.paymentMode == .freeTrial,
                      intro.periodCount == 1, (intro.period.unit == .week && intro.period.value == 1 ||
                        intro.period.unit == .day && intro.period.value == 7) else { continue }
                trial = true
            }
            offers.append(Offer(id: product.id, title: title, price: product.displayPrice, period: period,
                                badge: product.id == Paywall.prefix + "yearly" ? monthly.flatMap { savingBadge(yearly: product.price, monthly: $0) } : nil,
                                product: product, freeWeek: trial))
        }
        return offers
    }

    /// What a year costs less than twelve months, rounded down so it never
    /// overstates. Nothing under 5%, which isn't worth a badge.
    static func savingBadge(yearly: Decimal, monthly: Decimal) -> String? {
        let twelveMonths = monthly * 12
        guard twelveMonths > 0, yearly < twelveMonths else { return nil }
        var fraction = (twelveMonths - yearly) * 100 / twelveMonths
        var floored = Decimal()
        NSDecimalRound(&floored, &fraction, 0, .down)
        let saving = NSDecimalNumber(decimal: floored).intValue
        return saving >= 5 ? String(localized: "Save \(saving)%") : nil
    }

    private static var isDemo: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "LivelyDemo")
        #else
        false
        #endif
    }

    /// `Config/Lively.storekit`'s local test prices, for demo mode.
    private static let demoOffers = [
        Offer(id: "hk.cautela.lively.pro.yearly", title: String(localized: "Yearly"), price: "$39.99", period: String(localized: "year"), badge: String(localized: "Save 33%"), product: nil),
        Offer(id: "hk.cautela.lively.pro.monthly", title: String(localized: "Monthly"), price: "$4.99", period: String(localized: "month"), badge: nil, product: nil),
        Offer(id: Paywall.prefix + "yearly_trial", title: String(localized: "Yearly"), price: "$39.99", period: String(localized: "year"), badge: nil, product: nil, freeWeek: true),
        Offer(id: Paywall.prefix + "weekly", title: String(localized: "Weekly"), price: "$2.99", period: String(localized: "week"), badge: nil, product: nil),
    ]
}
