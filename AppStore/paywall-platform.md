# First-party monetization for Lively

## Native paywall release

The first question is whether an eligible installation is more likely to pay
after seeing a free week on the yearly plan. Compare B with A. The second
question is whether replacing monthly with weekly improves the same outcome.
Compare C with B. Yearly stays selected in all three. A and B also differ in
the badge and checkout wording needed to describe their actual offers.

Use a planned decision date and compare the 14-day paid rate and gross per
assigned installation. Review 60-day repeat payments, revenue and adverse
lifecycle events before interpreting early weekly conversion as a durable
improvement. Review store currencies individually. The same currency and
storefront mix matters when comparing monetary returns. The dashboard's
conversion leader is descriptive and rollout is a staff decision. Use a
fresh targeted experiment to confirm a promising exploratory keyword result.

## Capability map

| Area | Implemented in Lively | Further parity work |
| --- | --- | --- |
| Offering delivery | Three weighted variants, ordered native plans, store-localized pricing, eligibility-specific trial copy, control fallback, persistent server-side assignment | Visual layout and copy authoring, versioned assets, storefront and build targeting, scheduled releases |
| Experiment operations | Authorized staff create runs, choose plans and weights, target a platform, placement or Apple Ads keyword, pause, resume, roll out or end a run | Pre-registered decision metrics, sample-size planning and multiplicity-aware inference across keyword searches |
| Subscription infrastructure | StoreKit and Play Billing, restore and manage flows, broker-verified Pro access, signed Apple notifications, authenticated Google push notifications and order verification | Cross-store account entitlements, explicit ownership-transfer rules, provider-history reconciliation and backfill |
| Analytics | Distinct install funnel, trial-to-paid and paid conversion, currency-specific realized gross, repeat charges, observed cancellations, billing issues, refunds and expirations | Net proceeds and refund amounts, normalized currency reporting, retention curves, renewal cohorts, realized and predicted lifetime value |
| Subscriber experience | Native store purchase, subscription management, restoration and existing account support | Self-service refund and plan-change journeys, cancellation feedback, win-back and promotional offers |
| Distribution and integrations | Both native storefronts, first-party D1 and the existing staff console | Web checkout and web-to-app links, outbound lifecycle webhooks, warehouse exports and third-party attribution connectors |

Cross-store access changes who owns a Pro grant when a shared device signs
out or a purchase is restored under another Lively account. Define those
transfer and recovery rules before migrating existing subscriptions. A web
checkout adds a payment processor, tax handling, customer receipts, refunds
and an account-linking journey. Each new customer flow needs its own in-context
preview under Lively's design approval process.

The [broker operating guide](../Server/key-broker/README.md#paywall-experiments)
covers the live store dependencies, staff roles, enrollment and measurement.
The RevenueCat references for the broader scope are [Paywalls](https://www.revenuecat.com/docs/tools/paywalls),
[Targeting](https://www.revenuecat.com/docs/tools/targeting),
[Experiments](https://www.revenuecat.com/docs/tools/experiments-v1),
[Customer identity](https://www.revenuecat.com/docs/customers/identifying-customers),
[Customer Center](https://www.revenuecat.com/docs/tools/customer-center) and
[Webhooks](https://www.revenuecat.com/docs/integrations/webhooks).
