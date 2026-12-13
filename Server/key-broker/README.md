# Lively key broker

A Cloudflare Worker that holds Lively's real Soniox API key and gives the app
short-lived, single-use temporary keys. The app connects to Soniox directly
with them, so audio never passes through the Worker.

```
POST /v1/soniox/key
Lively-Install-ID: 3F2C9A3E-6B1D-4C55-9A0E-2D7E8F1B4C6A
Lively-Region: us                      (optional)

200 {"api_key": "...", "expires_at": "2026-10-21T01:00:34.125Z",
     "expires_in_seconds": 20, "max_session_seconds": 120,
     "region": "us",
     "websocket_url": "wss://stt-rt.soniox.com/transcribe-websocket",
     "regions": {"us": "wss://stt-rt.soniox.com/transcribe-websocket"},
     "plan": "free"}
```

`POST /v1/soniox/tts-key` takes the same headers and returns the same shape
with a Text-to-Speech key for speech-to-speech mode: `usage_type` `tts_rt`, not
single-use (one connection opens a stream per sentence),
`max_session_duration_seconds` 120, and `websocket_url`/`regions` pointing at
`wss://tts-rt[.<region>].soniox.com/tts-websocket`. Its keys are counted under a
separate `tts:` prefix with independent daily budgets.

For each request the Worker calls Soniox's
`POST https://api[.<region>].soniox.com/v1/auth/temporary-api-key` with:

| Field | Value |
|---|---|
| `usage_type` | `transcribe_websocket` |
| `expires_in_seconds` | 20 for free listening, up to `KEY_TTL_SECONDS` (300) for Pro |
| `single_use` | `true` |
| `max_session_duration_seconds` | reserved seconds for free listening, up to `MAX_SESSION_SECONDS` (7200) for Pro |
| `client_reference_id` | subject hash, with a unique reservation suffix for free listening |

## Regions

Each Soniox region is a separate project with its own master key, and a
temporary key works only on its own region's WebSocket host
([data residency](https://soniox.com/docs/data-residency)).

| Region | Secret | Mints at | WebSocket |
|---|---|---|---|
| `us` | `SONIOX_API_KEY_US` (or the older `SONIOX_API_KEY`) | `api.soniox.com` | `stt-rt.soniox.com` |
| `jp` | `SONIOX_API_KEY_JP` | `api.jp.soniox.com` | `stt-rt.jp.soniox.com` |
| `eu` | `SONIOX_API_KEY_EU` | `api.eu.soniox.com` | `stt-rt.eu.soniox.com` |

A region without a secret is never offered. To pick the region, the Worker
tries these in order:

1. `Lively-Region`, if it's a region with a key. Anything else is ignored. The
   app sends the region its `RegionProber` measured as fastest.
2. A geographic fallback for the first connection or a failed mint. The
   broker prefers Japan for selected countries in East and Southeast Asia
   and Oceania (`request.cf.country`), the EU for Europe
   (`request.cf.continent` is `EU`), and the US elsewhere.
3. Any remaining configured regions, trying each project at most once.

The listening response lists the configured WebSockets in `regions`. iOS
and Android probe those hosts directly and send their choice on subsequent
listening and speech requests. A fallback key always carries the WebSocket
of the project that issued it. The broker checks that same project's usage
logs against the listener's shared daily allowance.

Use a separate Soniox project in each enabled region. Give its key
[permission](https://docs.soniox.com/authentication/api-key-permissions)
for **Temporary API keys**, **Speech-to-text, real-time**,
**Text-to-speech, real-time** and **Usage and limits**. Save it as the
corresponding Worker secret in the table above.

## Who gets keys

Callers can be anonymous. The app makes up a random UUID on first launch, keeps
it in the Keychain, and sends it as `Lively-Install-ID`. There's no App Attest,
so anyone who copies the request can get keys. A caller that has signed in
(see [Sign-in](#sign-in)) also sends `Authorization: Bearer <token>`. These
limits cap what that costs:

| Variable | Default | Limit |
|---|---|---|
| `PER_INSTALL_KEYS_PER_MINUTE` | 6 | keys per install per minute |
| `PER_INSTALL_MINUTES_PER_DAY` | 5 | listening minutes per install per UTC day |
| `PER_IP_KEYS_PER_MINUTE` | 30 | keys per IP per minute (IPv6 by /64) |
| `PER_IP_MINUTES_PER_DAY` | 1440 | listening minutes per IP per UTC day (anonymous only) |
| `PER_USER_KEYS_PER_MINUTE` | 10 | keys per account per minute |
| `PER_USER_MINUTES_PER_DAY` | 30 | listening minutes per account per UTC day |
| `TTS_INSTALL_MINUTES_PER_DAY` | 60 | read-aloud minutes per free install per UTC day |
| `TTS_USER_MINUTES_PER_DAY` | 120 | read-aloud minutes per free account per UTC day |
| `PRO_KEYS_PER_MINUTE` | 10 | keys per Pro subscription or account per minute |
| `PRO_MINUTES_PER_DAY` | 600 | listening minutes per Pro subscription or account per UTC day |
| `GLOBAL_KEYS_PER_DAY` | 100000 | keys for everyone per UTC day |
| `KEY_CHARGE_SECONDS` | 120 | maximum free reservation, fixed charge for Pro and read-aloud |
| `DENYLIST` | empty | comma-separated install, account or subscription hashes to refuse |

A signed-in caller is charged per account instead of per install, so its budget
follows it across devices. It isn't held to the per-IP daily budget, since
people behind one carrier NAT would use up each other's time. The per-IP
per-minute limit and the global cap still apply. Its keys carry the account's
hash in `client_reference_id`. A token that isn't valid gets 401
`signed_out`; the app then drops it and asks again anonymously.

### Free listening allowances

Hosted live translation grants at most five minutes per UTC day to a signed-out
installation and 30 minutes to a signed-in account by default. A signed-in
account shares its budget across devices. Signing in carries that device’s
anonymous listening into the account’s day. Signed-out listening on the same
device also counts previous signed-in use. Pro retains its existing fair-use
budget. Only Lively-funded live listening uses this allowance. On-device translation
and personal provider keys bypass it. Text requests and spoken readback have
separate provider limits.

The broker reserves at most `KEY_CHARGE_SECONDS` per single-use free listening
key and sets the provider's maximum connection duration to the exact grant.
Concurrent requests share the same daily ledger. The final grant can be
shorter. Failed mints release the reservation. Free clients have up to 20
seconds to start a stream. Soniox [allows resuming that stream after key
expiry](https://docs.soniox.com/stt/rt/stream-reconnect). Pro clients can
continue prewarming and refreshing spare keys.

Before a shorter grant or denial, the broker checks the issuing project's
[usage logs](https://docs.soniox.com/api-reference/other/get_usage_logs).
Each configured Soniox key needs **Usage and limits** permission. The broker
matches the unique reference it bound to each key and charges completed
input audio rounded up to whole seconds. It keeps no audio, transcripts or
project log payloads. The IP, key-rate and global counters still limit issuance.

While prior keys could be live or waiting for logs, a short `listening_pending`
429 lets the app retry without opening the paywall. An expired key missing
from a complete log query gets credit only after its last possible stream end
plus 60 seconds. Missing records can include failed streams, so this credit is
capped at one daily allowance per subject per UTC day. Unavailable or truncated
logs cannot release missing keys. Pre-migration reservations without a unique
reference remain charged until reset. Lookups are bounded to three pages
and 1.5 seconds per region, with a five-second cooldown per reservation.

Clients read `POST /v1/allowance` with their installation ID and optional
account bearer token. Reading a limit spends no time. The same policy is
returned on free listening key issuance and daily exhaustion. The app opens the Pro
paywall on exhaustion and offers sign-in to signed-out users.

The defaults are configured through `PER_INSTALL_MINUTES_PER_DAY` and
`PER_USER_MINUTES_PER_DAY`. In the staff console open **Paywalls → Daily free
time**, enter a test name, B's signed-out and signed-in minutes and its traffic
percentage. A receives the defaults. B receives the entered values. End the
test to return everyone to the defaults. Starting another run records a new
cohort. Signed-out assignments use the installation and signed-in assignments
use the account across devices. **Overview → Daily free time tests** shows
distinct listeners and how often they reach the cap by run, arm and sign-in
state. The same aggregates are available in the D1 view `allowance_results`.

To cut off one install or account without a redeploy, add its hash (the
part before `:` in the Soniox `client_reference_id`) to the D1 table:

```bash
npx wrangler d1 execute lively-key-broker --remote \
  --command "INSERT INTO denylist (install_hash, reason) VALUES ('<hash>', 'abuse')"
```

Change limits in `wrangler.jsonc` → `vars`, then deploy, or edit them in the
dashboard under Settings › Variables.

Errors are JSON `{error, message}`. A per-minute 429 carries a short
`Retry-After`, and the app retries it. A daily 429 (`Retry-After` over 60 s),
403 (denied) and 503 (global cap) stop listening and show `message`. A daily
429 also carries `plan`; on `free` the app offers Lively Pro.

## Text translation

Soniox translates speech itself, so text translation is only for turns it
doesn't cover, such as lines typed in the app. DeepSeek translates them through
Cloudflare AI Gateway; the Worker holds the prompt and the DeepSeek key.

```
POST /v1/translate
Lively-Install-ID: 3F2C9A3E-6B1D-4C55-9A0E-2D7E8F1B4C6A
(Authorization, Lively-Subscription and Lively-Play-Purchase as for keys)
{"text": "Hello!", "source": "en", "target": "zh", "script": "simplified",
 "context": [{"source": "…", "translation": "…"}]}

200 text/event-stream: OpenAI-style chat completion chunks
```

- The model is `DEEPSEEK_MODEL` (`deepseek-flash`, which DeepSeek points at its
  latest Flash), with thinking off for a fast first token.
- The `AI` binding reaches the `AI_GATEWAY_ID` gateway (`default`), so the
  Worker needs no gateway token. Requests skip the gateway's logs.
- Only the last 3 context turns are used, and text plus context is capped at
  `TRANSLATE_MAX_CHARS`.
- Each request counts 1 against its own budgets, kept apart from listening
  time: `*_TRANSLATIONS_PER_MINUTE` and `*_TRANSLATIONS_PER_DAY` per install,
  account, Pro subscription and IP, and `GLOBAL_TRANSLATIONS_PER_DAY`. A failed
  upstream call is refunded.

Set the key with `npx wrangler secret put DEEPSEEK_API_KEY`. Tests replace the
`AI` binding with a fake (`remoteBindings: false` in `vitest.config.ts`), so
they never reach Cloudflare.

## Lively Pro

Pro raises the daily budget to the `PRO_` limits. A caller is Pro if it sends
an active App Store or Google Play subscription or is signed in to an account
with `free_pro`.

### App Store subscriptions

The current Apple app is `hk.cautela.lively` (team `JYM7F5DWS2`). Deploy its
`APP_BUNDLE_ID` setting before validating purchases from the new TestFlight
app. Transactions and refund notifications for the old `sh.ian.lively`
development app are ignored. Apple's `APP_STORE_PRODUCT_IDS` are
`hk.cautela.lively.pro.monthly` and `hk.cautela.lively.pro.yearly`. Android
retains `sh.ian.lively.pro.monthly` and `sh.ian.lively.pro.yearly` in the
separate `PLAY_PRODUCT_IDS` allowlist, with `PLAY_PACKAGE_NAME=sh.ian.lively`.

The app sends its current StoreKit 2 transaction (`jwsRepresentation`) as
`Lively-Subscription` with each key request. `src/appstore.ts` checks it
without calling Apple:

1. The `x5c` chain: the intermediate must be signed by the copy of Apple Root
   CA - G3 in the source, not by whatever root the chain brings, and the leaf
   by the intermediate. Each must carry Apple's marker extension (leaf
   `1.2.840.113635.100.6.11.1`, intermediate `1.2.840.113635.100.6.2.1`), as
   Apple's own App Store Server Library requires, so other certificates under
   Apple's root, like developers' signing certificates, don't pass. Each must
   be valid at the transaction's `signedDate`.
2. The ES256 signature, with the leaf's key.
3. `bundleId` is `APP_BUNDLE_ID`, `productId` is in `APP_STORE_PRODUCT_IDS`,
   `environment` is in `APP_STORE_ENVIRONMENTS`, `expiresDate` is in the
   future, there's no `revocationDate`, and the original transaction isn't in
   `revoked_subscriptions`.

A bad or expired transaction is ignored, and the caller gets the free plan. A
transaction can't be forged, but it can be copied, so Pro usage is charged to
`subscription:<hash of the original transaction ID>`, wherever it's used.
Like an account, a subscription isn't held to the per-IP daily budget, and its
hash is the `client_reference_id`.

`APP_STORE_ENVIRONMENTS` includes `Sandbox`, which is where TestFlight
purchases happen, for free. Xcode's local StoreKit testing signs with a
certificate of its own, so the broker never accepts those transactions.

Renewals are new transactions, which StoreKit delivers to the app. Refunds
and revocations come from App Store Server Notifications V2:

```
POST /v1/appstore/notifications   {"signedPayload": "..."}   → 200 {"ok": true}
```

The payload and its `signedTransactionInfo` are checked the same way. `REFUND`
and `REVOKE` add the original transaction ID to `revoked_subscriptions`;
`REFUND_REVERSED` removes it. Anything else, or another app's notification, is
acknowledged and ignored. In App Store Connect, set **App Information › App
Store Server Notifications** to `https://lively.cautela.hk/v1/appstore/notifications`,
Version 2, for both Production and Sandbox.

### Paywall experiments

Lively owns offering delivery, random assignment, aggregate analytics, and the
staff controls. StoreKit and Play Billing supply localized prices, eligibility,
checkout and restoration. RevenueCat's [experiments](https://www.revenuecat.com/docs/tools/experiments-v1),
[offer eligibility](https://www.revenuecat.com/docs/tools/paywalls/creating-paywalls/supporting-offers)
and [targeting](https://www.revenuecat.com/docs/tools/targeting) informed the design.

**Store setup.** Keep the existing yearly and monthly products. Add
`hk.cautela.lively.pro.yearly_trial` and `hk.cautela.lively.pro.weekly` at the
same entitlement level in the existing Apple subscription group. Attach a
single free week to the separate yearly trial product. Configure the equivalent
Play subscriptions under the `sh.ian.lively.pro.` prefix with a `free-week`
acquisition offer. Confirm the renewable base prices in each storefront.
The local US example uses $39.99 yearly, $4.99 monthly and $2.99 weekly.

**Notifications.** Keep the Apple production Server Notifications V2 URL at
`/v1/appstore/notifications`. Configure Play real-time developer notifications
with an authenticated Pub/Sub push to `https://lively.cautela.hk/v1/play/notifications`.
Use that exact URL for the OIDC audience and set the broker's `PLAY_PUSH_EMAIL`
to the dedicated push service account. The existing Play API identity needs
access to subscription and order details. Test purchases are excluded from
monetary results. Verify delivery before enabling Android enrollment.
Set the broker's `PAYWALL_PLAY_PRODUCTION_BUILDS` to the comma-separated version
codes distributed on the Play production track. Add a version when it reaches
production. Internal-only versions cannot enroll new participants. Returning
participants keep their offering across version updates. Debug builds use the default paywall.
On a production build, Google first identifies a license tester when verifying
a test purchase. From then on the broker excludes the installation from every
experiment report and from further assignments.
[Google Play notifications](https://developer.android.com/google/play/billing/rtdn-reference)
and [Pub/Sub authentication](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions).

**Operating a run.** Apply the D1 migration and deploy both Workers. Set
`STAFF_PAYWALL_MANAGER_IDS` on the staff Worker to authorized Cloudflare
Access subject UUIDs. Managers open **Paywalls** to create a paused run,
choose three ordered offerings and weights, select a platform or placement,
and optionally target a verified iOS Apple Ads keyword ID. The initial
`plans-v1` run starts paused with equal weights. Start enrolls new eligible
installs. Pause preserves existing assignments. Roll out serves the selected
offering to the matching audience. End removes the rule from delivery.
Create a new run to change a hypothesis, including its weights or products.

**Delivery.** Both apps request an offering at the point of display. New
experiments enroll when all four supported SKUs are available and the store
confirms trial eligibility. Returning participants keep their assignment
while the experiment runs or is paused. If eligibility changes, the store
price and checkout text reflect the current offer. The default is the original
yearly/monthly paywall when configuration or products are unavailable.
A live assignment takes precedence over new targeting matches. Among new
matches, keyword rules take priority, then placement, platform and recency.
The client sends the assignment reference to the store at checkout. Verified
transactions join back to that run even after it ends.

**Reading results.** Analysts use **Overview** to compare assignments, unique
views and checkout starts, trial starts, trial conversions, paid conversion
and gross receipts per mature install in the original currency. View and
checkout signals are best effort. Assignment reserves an offering. Follow-up
starts when the client confirms receipt, displays the offer, or starts checkout.
A store-verified order with that assignment reference can also confirm delivery.
An unanswered reservation stays out of reports. The paid denominator includes
every confirmed assignment with 14 days of follow-up. Store orders count once, including renewals
within that window. Refunds, store fees and taxes are not deducted from gross.
Keyword segments use the Apple Ads keyword and match type, including attribution
arriving later. Apple does not expose the organic search query. The descriptive
paid leader uses nonoverlapping 99% Wilson intervals across all three variants.
Use one planned decision date and consider the revenue tradeoff before rollout.
The keyword summary also shows the highest observed 14-day gross per mature install
within each store currency, counting nonpayers in the denominator. It withholds
a revenue ranking for missing arms, ties or mixed receipt currencies. This is a
point estimate. Per-keyword comparisons are exploratory. The 60-day follow-up counts distinct
installs with repeat charges, renewal turned off, billing issues, refunds and
expiration. These are events observed during follow-up, including customers
who later recovered. Gross per mature install includes all verified charges
within 60 days in each currency.

### Google Play subscriptions

The Android app sells its own products (`PLAY_PRODUCT_IDS`) through Play
Billing and sends its current Pro purchase's token as `Lively-Play-Purchase`
with each key request. It never sends `Lively-Subscription`. A token isn't
signed data, so `src/play.ts` asks Google about it, but only when there's no
valid App Store subscription:

1. It signs an RS256 JWT as the service account in the
   `GOOGLE_PLAY_SERVICE_ACCOUNT` secret and exchanges it at
   `https://oauth2.googleapis.com/token` for an `androidpublisher` access
   token, which it keeps until a minute before it expires.
2. It gets `purchases/subscriptionsv2/tokens/{token}` for `PLAY_PACKAGE_NAME`
   from the Google Play Developer API.
3. The purchase counts if `subscriptionState` is `ACTIVE`, `IN_GRACE_PERIOD`
   or `CANCELED` (cancelled but paid through), a line item's `productId` is in
   `PLAY_PRODUCT_IDS` with an `expiryTime` in the future, and it isn't a
   `testPurchase` unless `PLAY_ALLOW_TEST_PURCHASES` is `true`.

Each answer is kept in memory for 5 minutes per token (but never past the
line item's expiry), bad tokens included, so a key every few minutes doesn't
ask Google every time. Google answering 400, 404 or 410 means a bad token. If
Google errors or can't be reached, the caller gets the plan it would have
without the purchase, and Google is asked again after 30 seconds. Refunds and
revocations expire the subscription at Google, so they take effect at the next
check.

A token can be copied too, so Pro usage is charged to
`subscription:<hash of "play:" + hash of the token>`, which can't collide with
an App Store original transaction ID. An upgrade or resubscription gets a new
token, and so a fresh daily budget.

`PLAY_ALLOW_TEST_PURCHASES` is `true` for now, like `Sandbox` for TestFlight:
license testers and internal testing tracks buy for free.

Without `GOOGLE_PLAY_SERVICE_ACCOUNT`, the header is ignored. To set it up once:

1. In Google Cloud, pick or create a project, enable the **Google Play Android
   Developer API**, and create a service account (IAM & Admin › Service
   Accounts) with no project roles. Under its Keys tab, add a JSON key.
2. In Play Console, go to **Users and permissions**, invite the service
   account's email, and grant it **View financial data, orders and
   cancellation survey responses** for Lively. It can take a while to work.
3. Store the key file's whole contents as the secret:

   ```bash
   npx wrangler secret put GOOGLE_PLAY_SERVICE_ACCOUNT < service-account.json
   ```

   Then delete the downloaded key file.

### Free Pro accounts

Accounts with `free_pro` get Pro without paying. Migration 0003 gives it to
every account that existed before Pro. To give it to someone, have them sign in
once, then:

```bash
npx wrangler d1 execute lively-key-broker --remote \
  --command "UPDATE users SET free_pro = 1 WHERE email = 'friend@example.com'"
```

Set it to 0 to take it away. The app rereads it at launch.

## Sign-in

Sign-in is optional: Sign in with Apple (iOS and macOS), Sign in with Google
(Android), or a 6-digit code sent by email. All three open the same account
for the same email.

```
POST /v1/auth/email/start   {"email": "a@example.com"}
200 {"ok": true, "expires_in_seconds": 600}

POST /v1/auth/email/verify  {"email": "a@example.com", "code": "123456"}
200 {"token": "<43 chars>", "user": {"id": "<uuid>", "email": "a@example.com", "free_pro": false}}

GET  /v1/auth/me            Authorization: Bearer <token>   → {"user": {...}}
POST /v1/auth/logout        Authorization: Bearer <token>   → {"ok": true}
POST /v1/auth/delete        Authorization: Bearer <token>   → {"ok": true}
```

`user` is `{id, email, free_pro}`. Delete removes the account, all its sessions
and any pending code. Usage counters hold only a hash of the account ID and
expire within a day. A subscription isn't tied to an account, so it keeps
working.

| Variable | Default | Meaning |
|---|---|---|
| `EMAIL_FROM` | `login@lively.cautela.hk` | sender address |
| `CODE_TTL_SECONDS` | 600 | how long a code works |
| `CODE_MAX_ATTEMPTS` | 5 | guesses per code |
| `CODES_PER_EMAIL_PER_HOUR` | 5 | codes sent to one address per hour |
| `CODES_PER_EMAIL_PER_DAY` | 10 | codes sent to one address per UTC day |
| `CODES_PER_IP_PER_HOUR` | 20 | codes requested from one IP per hour |
| `SESSION_DAYS` | 365 | how long a session token lasts |

### Sign in with Apple and Google

```
POST /v1/auth/apple   {"identity_token": "<JWT>", "nonce": "<random>", "authorization_code": "<optional>"}
POST /v1/auth/google  {"id_token": "<JWT>", "nonce": "<random>"}
200 {"token": "<43 chars>", "user": {...}}      (as /v1/auth/email/verify)
```

The app gets an ID token from the system's sign-in sheet. `src/identity.ts`
checks it without calling the provider, apart from fetching its public keys
(cached for an hour):

1. The RS256 signature, with the key the token's `kid` names in
   `https://appleid.apple.com/auth/keys` or
   `https://www.googleapis.com/oauth2/v3/certs`.
2. The issuer, and the audience: `APP_BUNDLE_ID` for Apple, `GOOGLE_CLIENT_ID`
   for Google.
3. That it hasn't expired and was issued in the last 10 minutes.
4. The nonce. The app makes a random one per attempt; Apple's token carries its
   SHA-256, Google's carries it as is.

The account is found by the provider's ID for the person (`apple_sub`,
`google_sub`), or else by the token's verified email, which links it to an
account an emailed code made. A token without a verified email can't make an
account. People who use Apple's Hide My Email get an account under their
relay address, which the apps show as "Apple Account".

| Variable | Default | Meaning |
|---|---|---|
| `GOOGLE_CLIENT_ID` | empty | OAuth web client ID the Android app asks for tokens for; empty turns Google sign-in off (503) |
| `APPLE_TEAM_ID`, `APPLE_KEY_ID` | unset | the team and a Sign in with Apple key, for revoking |
| `APPLE_PRIVATE_KEY` (secret) | unset | that key's `.p8` contents |

Setting up:

- **Apple:** enable the Sign in with Apple capability on the
  `hk.cautela.lively` App ID (automatic signing does this from the
  entitlement). Apple asks apps to revoke their access when an account is
  deleted: create a key with Sign in with Apple enabled under Certificates,
  Identifiers & Profiles › Keys, set `APPLE_TEAM_ID` and `APPLE_KEY_ID` in
  `wrangler.jsonc`, and `npx wrangler secret put APPLE_PRIVATE_KEY` with the
  `.p8` file's contents. With those, sign-in exchanges the app's authorization
  code for a refresh token (stored on the account) and deleting the account
  revokes it. Without them, sign-in still works and nothing is revoked.
- **Google:** in Google Cloud Console › APIs & Services › Credentials, create
  an OAuth client of type **Web application** (its ID is `GOOGLE_CLIENT_ID`
  and the Android build's `livelyGoogleClientId`), and one of type **Android**
  for package `sh.ian.lively` with the SHA-1 of each signing certificate: the
  Play app signing key, the upload key, and the debug key for local builds.

### Codes

A new code replaces the last one, and a code works once. With the defaults,
someone guessing at an account gets 50 guesses a day, about a 1 in 20,000
chance. Emails are lowercased and trimmed; one email is one account. Codes are
stored as SHA-256 of the email and code, and sessions as SHA-256 of the token,
so a copy of the database can't sign anyone in.

Mail goes out through [Cloudflare Email
Service](https://developers.cloudflare.com/email-service/) via the
`send_email` binding `EMAIL`. Sending to any address needs the Workers Paid
plan, and `EMAIL_FROM`'s domain (`lively.cautela.hk`) must be onboarded under Email Service ›
Sending in the dashboard, which adds its SPF and DKIM records. `wrangler dev`
doesn't send: it logs each message and saves its text under `.wrangler/tmp/email/`.

Counters live in D1. Each request makes one batched, transactional upsert, so
concurrent requests can't both slip under a limit. Rejected and failed requests
are refunded. A cron job at :17 every hour deletes expired counters, codes and sessions.

## Offline voice packs

The iOS/macOS app's offline voices (Kokoro, CoreML; about 92 MB) download from
the broker instead of Hugging Face, so the download works wherever the broker
does and no third party sees the request.

- `GET /v1/voices/manifest` returns `src/voice-manifest.json`: the Hugging Face
  repository, a full commit hash, and every file's path, size and SHA-256.
- `GET /v1/voices/files/<revision>/<path>` serves one of those files from the R2
  bucket `lively-voice-packs` (binding `VOICES`), under the key
  `<id>/<revision>/<path>`.

A file that isn't in the bucket yet is copied from Hugging Face on its first
request, and R2 refuses the copy unless it has the manifest's length and
SHA-256. After that Hugging Face is never contacted for it. Only the pinned
revision's listed files are served, so the route can't be used as a proxy.
Neither route takes an install ID or a session, and neither is rate limited: R2
doesn't charge for egress, and the copy happens once per file.

The manifest is the pin. The app asks for it before each download and checks
every file against it, so to move the voices to another revision, replace
`src/voice-manifest.json` and deploy. No app release is needed, as long as the
new revision keeps the layout the app's runtime loads (`schemaVersion` 1: the
same model, G2P and dictionary file names, and a `voices/<id>.json` for each of
the 54 presets). The app refuses anything else. Installed packs keep the
manifest they were downloaded with. The app compares its checksums with this
manifest when Settings opens and, if any file differs, offers the user an
update; it never downloads one unasked. Objects for old revisions stay in the
bucket until you delete them.

After changing the pin, fill the bucket before users do, so nobody waits on the
copy of the 82 MB model file:

```bash
npm run voices:warm                   # requests every pinned file once
```

## Pages

The Worker also serves `/` and the App Store's required pages: `/privacy`,
`/support`, `/terms`, and `/delete-account`. Each gives `support@lively.cautela.hk` as the contact. Mail to it
needs Cloudflare Email Routing on the `cautela.hk` zone (Email › Email Routing ›
Routing rules), with the `lively.cautela.hk` subdomain onboarded and
`support@lively.cautela.hk` forwarded to the existing verified support inbox.

## Develop

```bash
npm install
cp .dev.vars.example .dev.vars        # then put a real SONIOX_API_KEY_US in it
npm run db:migrate:local
npm run dev                           # http://localhost:8787
npm test                              # vitest in workerd, Soniox mocked
npm run typecheck
```

App builds use the deployed broker. To try local changes in the simulator or
the Mac app, set the Debug `LIVELY_KEY_BROKER_URL` to `http://localhost:8787`
for the session, and don't commit it.

Cloudflare's bot check turns away some generic clients, such as Python's
`urllib` default user agent (error 1010). curl and the app get through. Set a
`User-Agent` in scripts.

## Deploy

The broker runs at **https://lively.cautela.hk**, a Workers custom domain on the
`cautela.hk` zone, on the Cloudflare account for ian@cautela.us (account
`1020dc9a8bd7a82cd0801975a100d3ee`). The R2 bucket `lively-voice-packs` must
exist before the first deploy that binds it (`npx wrangler r2 bucket create
lively-voice-packs`), and the deploy token needs **Account › Workers R2 Storage
› Edit**. The D1 database `lively-key-broker` is in
WNAM. Smart Placement runs the Worker near D1 and Soniox's API, so a caller in
Asia makes one long round trip instead of one per upstream call.

The previous `lively.ian.sh` custom domain remains attached to the same Worker
and database for installed TestFlight builds. Its public document pages redirect
to `lively.cautela.hk`; API calls stay on their original host so authenticated
requests preserve their headers. New builds use only the Cautela endpoint.

### Automatic

`.github/workflows/deploy-key-broker.yml` runs the type check and tests on every
push and pull request that touches `Server/key-broker/`. On `main` it then
applies D1 migrations and runs `wrangler deploy`. It needs one repository
secret, `CLOUDFLARE_API_TOKEN`:

1. In the Cloudflare dashboard, go to My Profile › API Tokens › Create Token
   and use the **Edit Cloudflare Workers** template. Add **Account › D1 ›
   Edit**. Limit it to the ian@cautela.us account.
2. `gh secret set CLOUDFLARE_API_TOKEN --repo iangcarroll/lively` and paste
   it.

A push to `main` deploys the broker and then the staff console. To deploy
without a push, use Actions › Deploy key broker › Run workflow.

### By hand

```bash
cd Server/key-broker
npx wrangler login                   # as ian@cautela.us
npm run db:migrate                   # applies migrations/ to the remote D1
npm run deploy
```

To rotate a Soniox key, run `npx wrangler secret put SONIOX_API_KEY_US` (or
`_JP` or `_EU`). The deployed US key is still named `SONIOX_API_KEY`, which works until
`SONIOX_API_KEY_US` is set; delete it after. The keys aren't in the repo or in
CI, and the deploy workflow leaves them alone.

To set the broker up from scratch on another account, run `npx wrangler d1
create lively-key-broker`, then put the new `database_id` and `account_id` in
`wrangler.jsonc`. Next run `npm run db:migrate`, set the secret, and deploy.

The app reads the URL from `LIVELY_KEY_BROKER_URL` in `Lively.xcodeproj`
(target › Build Settings), for both Debug and Release.

### China

`*.workers.dev` is often blocked or slow in mainland China, so the app uses the
custom domain (`routes` in `wrangler.jsonc`). Once a route is set, the
`workers.dev` URL is turned off. Whether `lively.cautela.hk` is reachable from mainland
China hasn't been tested.

In the Soniox console, set a budget on the account that owns the key. It's the
last backstop if the limits above are set too loosely.

## Store reviewer account

`APP_REVIEW_EMAIL` is a Worker secret reserving one dedicated demo address.
Use a random, unguessable address and share it only through App Store Connect
along with its six-digit code. Publishing the address lets anyone exhaust its
normal sign-in limits and deny reviewers access. Neither credential belongs
in the app, repository, or public review discussion.
`APP_REVIEW_CODE_HASH` is a Worker secret containing the first 128 bits of
SHA-256 of `code:<normalized email>:<code>` in lowercase hex (the same format
as the broker's existing code hashes).
The deployment workflow copies the two same-named GitHub Actions secrets to
the Worker together after deployment. If both GitHub secrets are absent, it
leaves existing Worker secrets unchanged; supplying only one fails the job.
Credentials are trimmed and validated before migrations or deployment; invalid
or partial input fails before production changes. Configure or rotate the
address and matching hash together.

Reviewers open Settings → Account, enter the review address, request a code,
and enter the code in Review Notes. No email is sent for this address. Every
request still creates a ten-minute, single-use challenge with the usual
per-email, per-IP, and guessing limits. Other accounts always receive random
email codes. Missing or invalid configuration disables the reserved address.
Rotating the secret invalidates outstanding challenges; existing sessions
last until logout, deletion, expiry, or explicit revocation.

Keep the account free of personal data. A normal free account lets Apple test
the purchase flow; use sandbox purchases for Pro. Do not grant `free_pro` to
the review account because it would hide the subscription purchase UI.
To disable review access, remove the hash secret while retaining the reserved
email, and revoke that account's sessions in D1. Never reuse a personal account
as the reviewer address.

## Apple Ads keyword conversions

After the D1 migration and the attribution-enabled iOS release, run this from
`Server/key-broker` to see which bid keywords acquired paying Pro subscriptions.
The detailed report is private to D1 operators. A row appears after the first
attributed install for any keyword ID in a configured campaign. Adjust the UTC cohort dates to the flight you want to read.

```sh
npx wrangler d1 execute lively-key-broker --remote --command "
  SELECT campaign_id, ad_group_id, keyword_id,
         CASE WHEN keyword_id IS NULL THEN '(keyword not provided)'
              ELSE coalesce(keyword, 'Keyword ' || keyword_id) END AS bid_keyword,
         match_type, sum(installs) AS attributed_installs,
         sum(paid_subscriptions) AS paid_subscriptions
  FROM apple_ads_keyword_conversions
  WHERE install_cohort_utc BETWEEN '2026-11-19' AND '2026-12-16'
  GROUP BY campaign_id, ad_group_id, keyword_id
  ORDER BY paid_subscriptions DESC, attributed_installs DESC"
```

A cohort starts when the broker first receives a successful Apple attribution.
Only installs that opened the updated app and returned a matching campaign appear.
Use `claim_type = 'Click'` and `conversion_type = 'Download'` to limit the
report to tap-through new downloads. Search Match can omit the keyword.
For broad match, the keyword is the bid term. Apple does not provide the
customer's search phrase. The staff overview displays a new keyword by ID as soon
as an attributed install arrives. If Apple omits the ID, the report groups it
under “Unreported keyword.” The hourly broker job looks up uncatalogued IDs
through the Apple Ads Platform API when reporting credentials are configured.
It caches the bid term and match type, which also names earlier cohorts.
Add new Lively campaign IDs to `APPLE_ADS_CAMPAIGN_IDS` before enabling delivery.

For automatic name lookup, **API Read Only** for Lively’s campaign group is
sufficient. The production client uses the authorized **API Manager** role.
Register the API user’s P-256 public key in Apple Ads. Configure the
broker Worker secret `APPLE_ADS_REPORTING` as a JSON object with `adAccountId`,
`clientId`, `teamId`, `keyId` and `privateKey`. The private key must be PEM
PKCS#8 (`BEGIN PRIVATE KEY`). Supply the secret on stdin to
`npx wrangler secret put APPLE_ADS_REPORTING`. The broker signs short-lived
client assertions for the hourly keyword lookup and the staff bid editor. The main-branch
deployment can also install the JSON from a GitHub Actions secret of the same
name. Cloudflare retains the binding on subsequent deployments. Installs and
first payments are recorded independently of this job.
[Apple Ads API access](https://ads.apple.com/app-store/help/campaigns/0022-use-the-apple-ads-platform-api) · [Keyword queries](https://developer.apple.com/documentation/apple-ads-platform-api/post-keywords-query)

Each original Apple subscription counts once, after the first verified
positive-price production charge. Renewals can convert a free trial. Refunds
and later cancellations do not subtract a historical first payment. The
original purchase must carry the install's StoreKit app account token. Old
purchases, Family Sharing, tests and free account grants do not enter the
report. Production App Store Server Notifications V2 must point to
`/v1/appstore/notifications`. Install and purchase records can arrive in
either order. The report updates as later purchases or notifications arrive.

[Apple's attribution token and keyword fields](https://developer.apple.com/documentation/adservices/aaattribution/attributiontoken())

## Staff console

The staff web UI runs as a separate Worker on `admin-lively.cautela.hk`. Its
data bindings are the named `StaffReports` and `StaffBids` services on the
broker. The reporting service exposes fixed read operations. Staff can neither run SQL nor
change customer accounts or entitlements through it.

**Support** can look up one user by exact email or user ID, and browse every
production subscription under **Subscriptions**: a paged list, newest update
first, filtered by store and status (active, free trial, auto-renew off, grace
period, billing issue, paused, pending, expired, refunded). Each subscription
opens at `/subscriptions/<key>` with its store reference, app account token,
start and period end, recorded charges, its full event timeline and other
subscriptions with the same token. Search by an App Store original or later
transaction ID, a Google Play order ID (with or without its `..N` renewal
suffix) or an app account token. Store purchases can be anonymous: the token
is the `appAccountToken` (obfuscated account ID on Play) the app attaches,
which is the paywall experiment reference or, on iOS, the Apple Ads
attribution ID. It is not a Lively account. A complimentary Pro grant belongs
to an account.

**Analysts** see aggregate account creation, complimentary grants, production
store records, and Apple Ads install cohorts with subsequent first payments.
The registration chart covers the current UTC day and the preceding 13 UTC
days and includes accounts that still exist. Subscription counts include
ended records. Use the store consoles for active subscriber and revenue totals.

**Apple Ads managers** can select a Lively campaign, open a keyword or ad group
default, and save its maximum USD bid per tap. Search Match uses its group
default. The broker scopes each operation to the configured account and
`APPLE_ADS_CAMPAIGN_IDS`, verifies the target’s parents and manual bid
strategy, then reads the saved amount back from Apple. A stale form must be
reviewed again. A short D1 lease serializes staff changes in one ad group.
Apple Ads’ own console can update a bid independently. An unconfirmed write
requires reloading the current bid before retrying.

### Data coverage

Migration 0007 imports existing verified first App Store payment dates.
`subscription_observations` holds the latest state of each production
subscription and `subscription_events` its timeline (migration 0013, which
starts each existing record's timeline with its last known state).

- Every signed production App Store notification adds one event, deduplicated
  by `notificationUUID`, with its subtype and transaction ID. `SUBSCRIBED`,
  `DID_RENEW` and upgrades record the signed price as a charge.
- Every Google Play real-time notification adds one event, deduplicated by the
  Pub/Sub message ID. Purchases, renewals, recoveries and restarts record the
  order's actual charge from the orders API, once per order; a voided purchase
  is a refund and stays refunded when Google later reports it expired. A
  fresh Play check on a key request adds an event only when the state changes.
- The latest state only moves forward in time. A paid-through status past its
  period end shows as expired.

Sandbox, TestFlight and Play test purchases are excluded. A subscription may
never reach the broker, and there's no backfill from Apple or Google, so
history starts at migration 0013. Recorded charges are gross, in the original
currency, and only cover charges the broker verified; use the store consoles
for revenue. Failed reporting writes emit a generic operational error and do
not change entitlement decisions. Records hold store transaction and order IDs
and app account tokens, never purchase tokens, signed receipts, customer email,
user IDs or payment details. Subscription history is kept indefinitely.

### Deployment and access

1. In Cloudflare Zero Trust create a self-hosted Access application for the
   entire `admin-lively.cautela.hk` hostname. Select the Cloudflare account
   identity provider with **Restrict to account members** enabled. Configure
   the Allow policy to include that login method and require the approved staff
   email address. Set a four-hour session and omit Bypass and Service Auth
   policies. Record the application audience, identity-provider ID and each
   approved staff member's Access user UUID.
2. Apply the broker migrations and deploy the broker through its existing
   workflow to publish the named RPC service.
3. Every push to `main` deploys the separate UI right after the broker
   deployment succeeds, using the existing deployment credential. To deploy
   only the UI, run the **Deploy key broker** workflow on `main` with target
   `staff`. An unconfigured UI
   denies all requests. Its workers.dev route and version preview URLs are
   disabled.
4. Use `npx wrangler secret put NAME --config wrangler.staff.jsonc` for
   `STAFF_ACCESS_ISSUER` (the exact HTTPS team origin, e.g.
   `https://your-team.cloudflareaccess.com`), `STAFF_ACCESS_AUD`, `STAFF_IDP_ID`,
   `STAFF_SUPPORT_IDS`, `STAFF_ANALYST_IDS` and `STAFF_ADS_MANAGER_IDS`. Each role accepts a
   comma-separated list of exact Access user UUIDs. Leave an unused role unset.
   Assign each role separately. The main-branch staff deployment can install
   `STAFF_ADS_MANAGER_IDS` from the same-named Actions secret. The Apple
   credential stays on the broker.
   For a second login by email, add One-time PIN to this application's providers.
   Attach a separate Allow policy that includes the One-time PIN login method and
   requires the exact mailbox. Set the Actions secrets `STAFF_OTP_IDP_ID` (the
   PIN provider ID), `STAFF_OTP_EMAIL` (that mailbox), and
   `STAFF_OTP_ROLE_SUBJECT` (the existing staff user's Access UUID). Both logins
   use that user's current role grants. Audit entries identify the actual login.
5. Check each role with its own staff identity. Confirm an unassigned identity,
   a missing assertion and a different identity provider are denied. Remove a staff
   UUID to revoke its role. Access sessions can also be revoked in Zero Trust.

Before serving a screen or stylesheet, the Worker validates the
`Cf-Access-Jwt-Assertion` RS256 signature against the configured team's
rotating keys. It checks the issuer, application audience, token type, issue
time, validity window, and local role for the signed subject. The runtime
Access identity must independently match the subject and email and confirm
an allowed IdP and an identity age under four hours. The PIN provider also requires the configured mailbox.
Missing claims, an unavailable signing key, or a request that bypasses Access
deny the read before the report service is called. Lookups use same-origin
POST bodies. Worker responses disable caching and scripts. Successful reads,
misses, access denials, rate limits and backend failures emit structured
`lively_staff_access` events with the staff UUID, operation and outcome.
Bid events also identify the campaign, group and keyword. Successful saves
record the confirmed USD amount. Customer search terms, record contents
and request bodies are omitted.
Staff data requests share a per-operator rate limit of about 60 per minute
per Cloudflare location. Use the staff Worker's logs for access review.

Cloudflare documents the [trusted Access context](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [Cloudflare account identity provider](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/), [application token validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
and [per-location rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).

### First-party app usage

Release builds on iOS, macOS and Android send `POST /v1/app-usage` on foreground
transitions. Each install generates a separate random usage UUID and sends it in
`Lively-Usage-ID` with its platform and cumulative daily opens, observed closes
and total seconds of completed sessions. The client saves totals locally before
upload and retries while foregrounded and on the next open. Both sides retain the
current UTC day and the preceding 29 days. Updates use a per-install, per-day
maximum for each counter so retries and out-of-order requests cannot inflate them.
A foreground session crossing midnight marks the new UTC day active.

The analyst Overview counts distinct reporting installations for the current UTC
day and trailing 7 and 30 UTC days. Multiple devices count separately. Mobile
sessions start when the app comes forward and close on backgrounding. Mac sessions
follow app focus. Session length is assigned to the day of the observed close.
A crash or abrupt termination can leave an open without a close. The current day
is partial, offline uploads can revise earlier days, and older app builds have no
lifecycle telemetry. The broker stores a purpose-specific hash of the usage UUID
and exposes only aggregates through the existing analyst report.
