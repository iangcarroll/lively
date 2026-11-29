# Lively iOS acquisition plan

**Updated November 28, 2026 (Pacific).** All five US Apple Ads Search Results campaigns are **running**. All eight ad groups are enabled. The **US$1,000 total cap** includes the initial language-pair test. The five campaigns share a stop time of **December 6 at 8:00 a.m. Pacific**. [Apple Ads dashboard](https://app-ads.apple.com/cm/app/25739240/report)

## November 23–December 6 priorities

Prioritize English-speaking US travelers who need to ask a real question and understand the reply. Start with the Japan train-platform conversation. It already has a working demo and an approved English product page. A tip in a Seats.aero Japan guide could reach travelers just after they book.

| When | Action | How to decide |
| --- | --- | --- |
| Completed November 22 Pacific | Recorded the US search baseline and assigned **Japanese** to **Japanese for your trip** and **Chinese** to **English and Chinese conversations**. | Review impressions, first-time downloads and conversion after 7 and 14 full UTC days. Search totals include Apple Ads, so read each page alongside its paid ad group and check the trend again after the December 6 cutoff. [Apple’s keyword setup](https://developer.apple.com/help/app-store-connect/create-custom-product-pages/configure-multiple-product-page-versions) · [Apple’s acquisition reporting](https://developer.apple.com/videos/play/wwdc2026/8010/) |
| Days 1–7 | Produce one English demo. Show two people at a station sharing an iPhone, then show the translated answer facing the person who needs it. Use it in the Seats.aero placement proposal and the searchable Kyoto guide. Give each its own link to the Japanese page. | Record which placements go live, visits and first-time downloads per link. Use the channel thresholds below before making another destination demo. |
| November 28–December 6 | Raised five bids and added four exact terms for offline, travel, Japanese and Mandarin translation. See the [November 28 bid test](#november-28-bid-test). | Review spend, impressions, taps and tap-through new downloads after 48 hours. Check first-paid Pro subscriptions separately as the cohorts mature. |
| Days 7–14 | Review the Japanese and Chinese pages, the two placements and the existing screenshot test. Prepare a subtitle or first-screenshot change only if there is a specific problem to address. | If people reach a page but rarely download, test how clearly the first screenshot shows the conversation. If few people reach it, work on distribution first. Review paid subscriptions again when the 35-day cohorts mature. |

## Launch and spend

- We first launched the Japanese and Chinese ad groups with six English exact-match keywords under a **US$250 cap**. Brand, Category, Competitor and Discovery were paused at that point.
- Later on November 21 we activated those four campaigns and extended Language pair to the same end date. **None of the five campaigns is paused.** Apple reported **US$0.00** at the launch check. Reporting can lag by up to three hours. [Campaign dashboard](https://app-ads.apple.com/cm/app/25739240/report)
- Apple schedules these campaigns in Hong Kong time. Its settings export shows November 20 as the original start date and **December 7 at 00:00 HKT** as the saved end time on all five. Counting both dates and the days spent paused gives a conservative upper bound of **18 × US$55 = US$990** across the entire test. Actual spend depends on taps. [How Apple applies dated campaign budgets](https://ads.apple.com/app-store/help/bids-and-budget/0016-manage-budgets)

## What is done

| Area | Verified status |
| --- | --- |
| Targeting | The five campaigns have 21 exact keywords and three broad keywords. Discovery excludes the original 17 exact keywords at campaign level. [Campaign settings and keyword list](https://github.com/iangcarroll/lively/tree/main/AppStore/apple-ads) |
| Attribution | The broker and database migration are deployed, production App Store notifications point to the broker, and the launch reporting catalogue covers the original 20 bid keywords. Migration 0009 supplies names for the four November 28 additions. The broker can resolve later keyword IDs with its hourly Apple Ads keyword lookup. The updated privacy policy and App Store privacy label are published. [Attribution PR](https://github.com/iangcarroll/lively/pull/19) · [Privacy policy](https://lively.cautela.hk/privacy) |
| iOS release | The US App Store carries **0.1.2 (202611200104)** with AdServices attribution. It requires iOS 26.0 or later. [Release PR](https://github.com/iangcarroll/lively/pull/20) · [US App Store](https://apps.apple.com/us/app/lively-live-translator/id6835590432) |
| US product pages | Apple approved all four custom pages and the **Live transcript vs. offline voices** product page optimization test. The four custom ads are enabled in the groups shown below. [Product pages in App Store Connect](https://appstoreconnect.apple.com/apps/6835590432/distribution/productpages) |
| Localization | The public iOS interface, onboarding and 0.1.2 store listing are in English. Japanese and Traditional Chinese listing copy and screenshots are prepared for a later storefront launch. [Storefront PR](https://github.com/iangcarroll/lively/pull/18) · [Localized assets](https://github.com/iangcarroll/lively/tree/main/AppStore/localizations) |

## Paid delivery checks

**November 22, 2026, around 4:30 p.m. Pacific**, roughly 22 hours after launch. All five campaigns showed Running. The figures below cover the launch through the check, including the partial November 23 UTC reporting day. Apple Ads reporting can lag by three hours. [Campaign dashboard](https://app-ads.apple.com/cm/app/25739240/report)

| US campaign | Impressions | Taps | Spend | Tap-through installs |
| --- | ---: | ---: | ---: | ---: |
| Discovery | 1 | 0 | $0.00 | 0 |
| Brand, Category, Language pair and Competitor combined | 0 | 0 | $0.00 | 0 |
| **Total** | **1** | **0** | **$0.00** | **0** |

Discovery’s **Broad** group received the impression on the bid keyword **speech translation**. The production attribution report had **0 attributed installs and 0 first-paid Pro subscriptions** across launch cohorts. With no taps, cost per install and tap-to-install conversion are undefined. There is too little delivery to judge a keyword, product page or paywall. [Discovery report](https://app-ads.apple.com/cm/app/25739240/report/campaign/2145166598) · [Pro attribution definitions](https://github.com/iangcarroll/lively/blob/main/Server/key-broker/README.md#apple-ads-keyword-conversions)

The November 22 evening eligibility check found all five campaigns, eight ad groups and 20 bid keywords running. Delivery still totaled one impression. There were no CPA caps or audience restrictions beyond the US storefront and compatible devices. The exact negatives were confined to Discovery. Apple’s US keyword tool rated 14 of 20 terms at 1/5 for popularity, including five of the six language-pair terms. Both **voice translator** and **live translator** scored 3/5. Apple suggested a US$2.76 starting bid when creating an ad group in either Category or Language pair. Our corresponding bids are US$1.00 and US$1.10. Apple gave no keyword-specific bid recommendation or reason for a lost auction. Allow 24–48 hours for new campaigns to gather data. [Campaign dashboard](https://app-ads.apple.com/cm/app/25739240/report) · [Apple’s delivery guidance](https://ads.apple.com/app-store/help/reporting/0007-tips-for-solving-performance-issues)

**November 23, around 4:20 p.m. Pacific**, roughly 46 hours after launch. All five campaigns were running. Cumulative delivery reached **9 impressions, 1 tap, US$0.67 spent and 0 installs**. Discovery’s Search Match group generated all eight additional impressions and the first tap. Apple had no search-term row for that group. Discovery Broad still had one impression and zero taps. The four exact-match campaigns had zero impressions. The production staff report showed zero ad-attributed installs and zero subsequent first-paid Pro subscriptions. This check includes the partial November 24 UTC reporting day. [Discovery report](https://app-ads.apple.com/cm/app/25739240/report/campaign/2145166598) · [Lively staff overview](https://admin-lively.cautela.hk/overview)

### November 28 bid test

At the November 28 Pacific check, Apple’s last-seven-days report (UTC) showed **57 impressions, three taps, one tap-through install and US$1.77 spend**. Discovery Search Match had 53 impressions and all three taps. Broad had four impressions. Brand, Category, Language pair and Competitor each had zero impressions. Apple grouped the converting search under “Low volume terms.” The staff overview showed zero attributed installs in its 14-day window. The keyword and subsequent payment for Apple’s install are unknown. [Discovery report](https://app-ads.apple.com/cm/app/25739240/report/campaign/2145166598) · [Staff overview](https://admin-lively.cautela.hk/overview)

| Campaign and group | Target | Previous max per tap | Live max per tap |
| --- | --- | ---: | ---: |
| Discovery · Search Match | Automatic matching | $0.70 | $3.00 |
| Category · Conversation | Exact `voice translator` / `live translator` | $2.76 / $1.00 | $6.00 / $10.00 |
| Category · Conversation | Exact `conversation translator` | $1.00 | $4.00 |
| Category · Offline | Exact `offline voice translator` | $0.85 | $4.00 |
| Category · Offline | Exact `offline translator` / `travel translator` | New | $2.75 / $2.25 |
| Language pair · Japanese | Exact `japanese translator` | New | $2.75 |
| Language pair · Chinese | Exact `mandarin translator` | New | $2.50 |

Apple’s US keyword picker rated each new exact term 2/5 for search popularity. Selected alternatives including `japanese to english`, `chinese to english` and `offline translation` scored 1/5. The bids above are test ceilings we chose. Apple suggested $14 per tap for the generic `translator` and $24 for `live translation`. Apple’s recommendations supplied no install, spend or CPA estimate for any of the 124 suggested keywords. Its target CPA API returned no US suggestion for Lively. Apple requires at least 10 installs in that market within the past 28 days to provide one. [Target CPA eligibility](https://developer.apple.com/documentation/apple-ads-platform-api/query-target-cpa-suggestion) [Category keywords](https://app-ads.apple.com/cm/app/25739240/report/campaign/2145166596?tab=1) · [Language pair keywords](https://app-ads.apple.com/cm/app/25739240/report/campaign/2145166599?tab=1)

Compare delivery from the change forward. Review any tested term after $12 spend with zero tap-through new downloads, and pause at the existing $40 threshold after allowing for reporting lag. Keep Discovery eligible for the four new queries while testing whether the exact terms can win impressions. If an exact term starts delivering, add its exact negative in Discovery to separate traffic. Use the keyword-level conversion view to distinguish broad and exact `travel translator`; the staff overview groups both by name. The existing $55 combined average daily budget, $1,000 total cap and December 6 stop apply.

## App Store search and creative

**Pre-assignment baseline, November 22, 2026 Pacific.** In App Store Connect Metrics, select **United States** and **App Store Search**, then group by **Product Page**. The latest available report covered August 24–November 21 UTC, including Lively’s November 19 launch. Apple showed **Not Enough Data** for all four custom pages across the measures below. November 22 UTC had not yet been reported. Apple begins showing custom-page results after five individual Apple Accounts make first-time downloads on that page. A dash is an unreported value. [App Store Connect Analytics](https://appstoreconnect.apple.com/apps/6835590432/analytics/metrics) · [Apple’s reporting threshold](https://developer.apple.com/help/app-store-connect-analytics/acquisition/custom-product-pages/)

| US App Store Search before assignment | Impressions | Product page views | First-time downloads | Conversion rate |
| --- | ---: | ---: | ---: | ---: |
| Japanese for your trip | — | — | — | — |
| English and Chinese conversations | — | — | — | — |
| Face-to-face conversations | — | — | — | — |
| Offline travel translation | — | — | — | — |

At **7:13 p.m. Pacific on November 22 (03:13 UTC November 23)**, we added the two keywords to the approved en-US pages and verified each assignment by reading it back from App Store Connect. All four pages were visible and configured as ad destinations. Apple lets a page appear for a unique selection of keywords from the latest approved version. Assignments influence which page a searcher sees. Search rank and traffic still need to be measured. [Lively’s product pages](https://appstoreconnect.apple.com/apps/6835590432/distribution/productpages) · [Apple’s custom product pages](https://developer.apple.com/app-store/custom-product-pages/)

| Existing page | Before | Verified after | Next use |
| --- | --- | --- | --- |
| Japanese for your trip | None | **Japanese** | Reuse the Kyoto conversation in the guide and store artwork. |
| English and Chinese conversations | None | **Chinese** | Use the existing Taipei ticket conversation. A mainland China guide needs its own tested scenario. |
| Face-to-face conversations | conversation, interpreter | **conversation**, **interpreter** | Use this page for demos of two people sharing a phone. |
| Offline travel translation | offline, travel | **offline**, **travel** | Show the advance download and a supported language pair working in airplane mode. |

**Final full pre-change day, November 22 UTC.** Both the Japanese and Chinese pages still showed insufficient data for US App Store Search impressions, views, first-time downloads and conversion. Across all territories and sources, Lively recorded one first-time download that day and ten since launch. The app-wide totals through November 22 were 297 impressions, 37 product page views and one redownload. [App Store Connect Analytics](https://appstoreconnect.apple.com/apps/6835590432/analytics/overview)

November 23 UTC contains time both before and after assignment. Compare the first seven full days (November 24–30 UTC) and the first fourteen (November 24–December 7 UTC) with the pre-change baseline once Apple reports them. Record the corresponding Apple Ads results for the Japanese and Chinese ad groups alongside each window.

Keep **Lively: Live Translator** for this test. DigitalSail’s similarly named US app has about 23,000 ratings. Give travelers a reason to choose Lively in the subtitle and the first screenshot. At the next metadata revision, consider the English subtitle **Talk face to face on one phone**. Use the 100-character keyword field for relevant terms missing from the name and subtitle. Try specific phrases such as “offline Japanese translator” in guides first, then use actual search and download data to choose terms for the next listing revision. Omit third-party brands such as AirPods. Test Cantonese speech end to end before targeting it. Traditional Chinese text output alone establishes script support. [Competitor’s US listing](https://apps.apple.com/us/app/live-translator-ai-translate/id6740606431) · [Apple’s metadata guidance](https://developer.apple.com/app-store/product-page/) · [Lively’s listing](https://apps.apple.com/us/app/lively-live-translator/id6835590432)

Record the station conversation two ways. For the guide and YouTube, film both people and the shared phone. For the App Store, capture the actual iPhone screen and show the question and reply in 15–30 seconds, legible with sound off. Use a real face-to-face exchange for the first screenshot candidate. Keep the menu, address and offline screens as supporting images. The approved **Live transcript vs. offline voices** test covers screenshot order. Read its traffic estimate and results before starting an icon or screenshot experiment. Use Apple’s 90% confidence threshold before adopting a winner. [Apple’s app preview guidance](https://developer.apple.com/app-store/app-previews/) · [Product page optimization](https://developer.apple.com/app-store/product-page-optimization/)

Keep the current native rating prompt. Lively already requests a review once after two conversations with at least four completed translated turns apiece. iOS decides whether to display it. Review incoming feedback weekly and prioritize replies about obstacles to a successful conversation. [Lively’s prompt criteria](https://github.com/iangcarroll/lively/blob/main/Lively/Model/ReviewPrompt.swift) · [Apple’s ratings guidance](https://developer.apple.com/app-store/ratings-and-reviews/)

## US campaign setup before the November 28 bid test

| Running campaign | Average US$/day | Ad groups | Max US$/tap | Product pages by group |
| --- | ---: | --- | ---: | --- |
| Brand | 4 | Brand | 0.50 | Default |
| Category | 12 | Conversation / Offline | 1.00 / 0.85 defaults. Exact **voice translator** is 2.76 during the 24-hour test. | Face-to-face conversations / Offline travel translation |
| Language pair | 24 | Japanese / Chinese | 1.10 each | Japanese for your trip / English and Chinese conversations |
| Competitor | 4 | Other translators | 0.65 | Default |
| Discovery | 11 | Broad / Search Match | 0.70 each | Default |

Brand, Category, Language pair and Competitor use exact match. Discovery tests three broad terms (*travel translator*, *two way translator*, *speech translation*) and enables automatic Search Match only in its dedicated group. Promote promising search terms to exact match and add corresponding exact negatives to Discovery. [Target keywords](https://github.com/iangcarroll/lively/blob/main/AppStore/apple-ads/us-search.json)

## How to read the test

| Weekly question | Metric and source |
| --- | --- |
| Which terms bring new users? | In Apple Ads, divide tap-through **new downloads** by taps for the download rate, and spend by those new downloads for acquisition cost. Use the search terms report to find candidates for exact match. |
| Which keywords bring paying customers? | In the broker report, filter to tap-through new-download cohorts. Count the first positive-price production charge on each original Pro subscription once. Trials count when they convert. Renewals and restores add no second conversion. Broad match identifies the bid keyword. Apple can omit the keyword for Search Match, so report those installs at ad-group level. [Reporting query and definitions](https://github.com/iangcarroll/lively/blob/main/Server/key-broker/README.md#apple-ads-keyword-conversions) |
| Is the spend paying back? | Compare each keyword's spend with first-paid subscriptions from the corresponding acquisition period. Divide paid subscriptions by attributed installs for install-to-Pro. Broker cohorts start when the app delivers attribution. Label the cohort age and allow 35 days to assess conversion. The first-charge count is gross of later refunds and cancellations. |
| Where do users drop off? | First-conversation and Pro-screen views still lack keyword-level measurement. The launch-day organic download-to-paid cohorts had insufficient data. Record missing metrics as unavailable and fill in the organic baseline when Apple reports mature cohorts. [App Store Connect Analytics](https://appstoreconnect.apple.com/apps/6835590432/analytics/overview) |

## Economics and decisions

US Pro pricing is $39.99/year and $4.99/month. At a 15% commission those yield about $34 and $4.24 respectively per payment. At 30% the annual plan yields about $28. The **$28 blended first-year proceeds per paid subscriber** used below are a planning assumption. Confirm Small Business Program enrollment, renewal mix, refunds and translation costs before raising the budget. [US store listing](https://apps.apple.com/us/app/lively-live-translator/id6835590432) · [Soniox usage pricing](https://soniox.com/pricing)

| Install-to-Pro rate | Maximum cost per install at $28 per subscriber, before service costs |
| ---: | ---: |
| 1% | $0.28 |
| 2.6% | $0.73 |
| 5% | $1.40 |
| 10% | $2.80 |

- Pause a keyword at roughly **$40 spent with zero new installs**. At roughly **150 new installs with zero paid subscriptions**, pause once the conversion window has elapsed.
- Let the campaigns end on December 6 Pacific. Scale only keywords whose mature cost per paid subscriber is below roughly **$28** and whose observed proceeds and service costs support it. Agree a new budget before extending the campaign dates.
- If no group clears break-even, address paywall reach before another flight. The free allowance is one hour a day anonymously and two when signed in. Neither subscription currently has an introductory offer. The open product decision is a yearly trial, a short trip pass or a smaller allowance for new anonymous users. Coordinate the chosen change across iOS and Android.

## Organic acquisition tests

Start with English-speaking US iPhone owners preparing for a trip. **Run two tests first:** one placement that reaches travelers after they book, and one guide travelers can find through search. Both can reuse the same Kyoto station demo and point to the approved **Japanese for your trip** page. The Taipei ticket demo and **English and Chinese conversations** page give us a second destination to test. All seven ideas below are proposed, unpaid placements.

| Channel | First test | What to count |
| --- | --- | --- |
| **1. Seats.aero travel content** | Propose a short “after you book Japan” tip for a relevant Seats.aero guide or editorial slot. Show two people confirming a train platform on one iPhone. Use one placement with its own App Store link. [Seats.aero guides](https://seats.aero/guides/gettingstarted) | Outbound clicks from that placement and first-time downloads from its link. |
| **2. Google organic search** | Publish an English guide on Lively’s site answering “How do I ask which train platform to use in Japan?” Include the phrase, a real transcript and steps a reader can use at the station. Offer the Japanese page after the answer. If the guide attracts travelers, repeat for buying a ticket in Taipei. [Google Search guidance](https://developers.google.com/search/docs/fundamentals/creating-helpful-content) | Search Console clicks from relevant queries, guide-to-store clicks, and first-time downloads from the guide link. Allow four weeks for the first search read. |
| **3. Study-abroad orientations** | Offer three US-facing Japan or Taiwan program advisers a one-slide arrival exercise. A student and partner role-play asking for a ticket, then scan the matching product-page QR code. CIEE’s Taipei program is one prospect. [CIEE Taipei](https://www.ciee.org/go-abroad/college-study-abroad/locations/taiwan/taipei) | Advisers who use the slide, orientation dates, QR visits and downloads by program. |
| **4. Independent tour operators** | Offer a Japan specialist a short offline-setup checklist for a single US departure. Ask whether its pre-departure pack can include the checklist and a link to **Offline travel translation**. InsideJapan’s US self-guided trips are an example. [InsideJapan self-guided trips](https://www.insidejapantours.com/us/self-guided-japan-holidays/) | Departures that include the checklist, clicks from each operator’s link and first-time downloads. |
| **5. Lively’s own YouTube channel** | Turn the Kyoto demo into a captioned 20-second Short and a one-minute walkthrough. Show the question, the other person’s reply and the split-screen transcript. Use the Short’s related-video link to reach the walkthrough and put the store link in the walkthrough description. [YouTube related videos](https://support.google.com/youtube/answer/14075157?hl=en) · [YouTube link placement](https://support.google.com/youtube/answer/13748639?hl=en) | Walkthrough views, store-link visits and first-time downloads. Use completion rate to refine the clip. |
| **6. US language schools** | Offer a free paired exercise to instructors who teach Japanese for travel. Students try asking for directions on their own and use the transcript to check what was understood. Japan Society’s traveler workshop illustrates the audience. [Japan Society traveler workshop](https://japansociety.org/events/crash-course-for-travelers-to-japan-march-30/) | Classes that try the exercise and first-time downloads from a classroom-specific QR link. |
| **7. App Store editorial** | For the next substantial release, nominate the face-to-face travel experience for US editorial consideration. Supply the real two-person demo, the release date and what changed. Give Apple at least two weeks’ lead time. [Apple featuring nominations](https://developer.apple.com/app-store/getting-featured/) | If featured, record the placement dates and compare US App Store Browse first-time downloads with the preceding week. Treat any lift as directional. |

**How to choose the next test.** If there is no suitable Seats.aero slot, start with the study-abroad slide alongside the search guide. At 7 and 14 days, record placements actually published, outbound visits, first-time downloads and hours spent. As an initial rule, try a second placement when the first yields at least five reported first-time downloads for four staff hours or less. Give search its four-week window. If clicks arrive but downloads stay unreported, check the link, traffic volume and destination before expanding. Review available subscription results at day 35.

Use a distinct App Store Connect campaign link for each channel and placement, pointing to the matching custom product page where appropriate. Apple credits a first-time download within 24 hours of a campaign-link visit and shows a campaign after five individual users have downloaded. Record smaller cohorts as **unreported**. Use the link’s App Store Connect metrics for organic acquisition and subscriptions where available. The broker’s keyword-to-Pro report measures Apple Ads. [Apple campaign links](https://developer.apple.com/help/app-store-connect-analytics/acquisition/campaign-links) · [Custom product pages](https://developer.apple.com/app-store/custom-product-pages/)

## Storefronts, positioning and later channels

All five campaigns use the **US storefront**, with English ad copy and English bid keywords. There is no device-language restriction, and Discovery can match additional search terms. Japan, Taiwan and Hong Kong are expansion candidates. Use the US results and the readiness of localized onboarding and listings to decide whether to test another storefront.

Show Lively on an iPhone running iOS 26 or later. The other person can read and reply without bringing headphones or installing anything. Apple’s Translate app also offers face-to-face conversation on one phone. Use Lively’s actual exchange and bilingual transcript as the pitch. Demonstrate offline use only after downloading and testing the specific language pair on the featured device. [Lively’s requirements and offline setup](https://apps.apple.com/us/app/lively-live-translator/id6835590432) · [Apple Translate](https://apps.apple.com/us/app/translate/id1514844618)

Use Lunar New Year and spring Japan travel as timely angles for English guides if the first placements bring downloads. Keep visa claims out of the US pitch. The 30-day UK passport waiver has specific eligibility and dates. Save Japanese and Chinese storefront launches for when the corresponding onboarding is ready. For an App Store in-app event, revisit the idea when there is a distinct, time-limited in-app experience worth opening Lively for. Apple excludes a price promotion alone, so a free Pro weekend by itself would not qualify. [China’s UK entry policy](https://www.mfa.gov.cn/eng/gjhdq_665435/3265_665445/3371_664802/) · [Apple’s in-app event criteria](https://developer.apple.com/app-store/in-app-events/)

Travel creator partnerships remain an option once we have a demo and destination page that earn downloads. Paid Meta, TikTok and Google acquisition stays deferred until the US test establishes viable acquisition economics.
