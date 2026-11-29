import Foundation
import StoreKit
import StoreKitTest
import Testing
@testable import Lively

@MainActor
final class StoreKitFlowTests {
    @Test func purchasesRestoreAndRefundChangeProEntitlement() async throws {
        let file = try #require(Bundle(for: Self.self).url(forResource: "Lively", withExtension: "storekit"))
        let session = try SKTestSession(contentsOf: file)
        session.disableDialogs = true
        session.clearTransactions()
        defer { session.clearTransactions() }

        let pro = Pro.shared
        pro.start()
        let offers = await Pro.offers(try await Product.products(for: Pro.productIDs))
        #expect(Set(offers.map(\.id)) == Set(Pro.productIDs))
        let yearlyTrial = try #require(offers.first { $0.id.hasSuffix("yearly_trial") })
        #expect(yearlyTrial.freeWeek)
        for alternate in ["weekly", "monthly"] {
            let (ordered, enrolled) = Paywall(experiment: "plans-v1", plans: ["yearly_trial", alternate]).resolve(offers)
            #expect(enrolled && ordered.first?.id == yearlyTrial.id && ordered.last?.id.hasSuffix(alternate) == true)
        }
        let (reviewOffers, reviewEnrolled) = Paywall.sandbox.resolve(offers)
        #expect(!reviewEnrolled)
        #expect(reviewOffers.map(\.id) == [Paywall.prefix + "yearly_trial", Paywall.prefix + "weekly"])
        let (partial, partialEnrolled) = Paywall.sandbox.resolve(offers.filter { $0.id != Paywall.prefix + "weekly" })
        #expect(!partialEnrolled && partial.map(\.id) == Paywall.control.resolve(offers).0.map(\.id))
        let (fallback, enrolled) = Paywall(experiment: "plans-v1", plans: ["weekly", "missing"]).resolve(offers)
        #expect(!enrolled && fallback.map(\.id) == Paywall.control.resolve(offers).0.map(\.id))
        #if os(iOS)
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let attribution = AppleAdsAttribution(directory: folder)
        #endif
        for offer in offers {
            session.clearTransactions()
            #if os(iOS)
            let product = try #require(offer.product)
            guard case .success(.verified(let transaction)) = try await product.purchase(options: attribution.purchaseOptions) else {
                Issue.record("StoreKit did not verify the test purchase.")
                return
            }
            let token = try #require(transaction.appAccountToken)
            #expect(attribution.purchaseOptions == [.appAccountToken(token)])
            #else
            let transaction = try await session.buyProduct(identifier: offer.id)
            #endif
            await pro.didBuy(offer, transaction: transaction)
            await pro.restore()
            #expect(pro.subscription?.productID == offer.id)
            #expect(pro.signedTransaction != nil)
            try session.refundTransaction(identifier: UInt(transaction.id))
            // StoreKit delivers the refund to Transaction.updates asynchronously.
            let deadline = ContinuousClock.now + .seconds(8)
            while pro.isSubscribed && ContinuousClock.now < deadline {
                try await Task.sleep(for: .milliseconds(50))
            }
            #expect(!pro.isSubscribed)
        }
    }
}
