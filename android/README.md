# Lively for Android

A native Android version of Lively, in Kotlin and Jetpack Compose with
Material 3. It shares Lively's conversation flows, cloud engines, key
broker, account and Pro allowance:

- **Automatic** conversations, as on iOS: choose only **Your language** and
  Lively finds the other from speech, with a Soniox `one_way` session and the
  same rules (the first other-language turn sets the partner, a different
  language needs two agreeing turns, the newest three waiting turns are
  filled in silently, and context resets after ten minutes idle). It is in
  **Settings › Conversation**, the languages sheet and the welcome tour, needs
  the Soniox engine and internet, and is the default for new installs;
  installs set up before it keep their pair. **Choose a pair** is unchanged.

- Face-to-face layout on phones (the far half upside down), a chat transcript
  from the ⋮ menu, and side-by-side columns at 600 dp and wider (unfolded
  foldables, tablets, landscape, Chromebooks).
- Soniox through the key broker by default, or Voxtral + Mistral with your own
  key. Keys entered in Settings are encrypted with an Android Keystore key.
- Soniox resumes the same stream after a brief network drop or interface
  change, recovers missed results, and resends the audio and controls the server
  missed. If resume is unavailable, Lively uses a fresh regional key and the
  existing backlog and catch-up sessions. A warm connection keeps the first
  tap on the mic fast.
- Tap the mic to start and stop, or hold it to listen only while it's
  pressed, as on iOS.
  The listening reminder fades five seconds after listening goes live and
  comes back when the phone is turned or moved for a handoff, as on iPhone
  (the game rotation vector, gyroscope and linear acceleration sensors stand
  in for Core Motion; no permission is needed). Stopped, connecting and
  offline guidance, and guidance with TalkBack on, stay visible.
  The Swift layouts also reserve space for guidance and typing controls, follow
  the newest turn through viewport or text-size changes, and keep manual history
  scrolling stable during those layout changes.
- Speech-to-speech, off by default: the ⋮ menu in face-to-face (or Settings) reads
  translations into the second language aloud with Soniox Text-to-Speech,
  muting the mic while it speaks unless headphones are connected.
  Separate incoming-headphone / outgoing-speaker playback is currently an
  iOS 26.2+ feature; Android uses its normal audio output.
- Optional **Set from location** in Settings and the welcome tour, and offered
  once by a card on the next open after the tour (a Material dialog here): asks for
  approximate location, then sets your system language (or English) and the
  language of the country you're in, as on iOS; see
  [../README.md](../README.md#languages-from-your-location). It uses the
  platform `LocationManager` and `Geocoder` (Core Location and MapKit on iOS),
  with the mobile network's country as a fallback.
- Typing instead of speaking from the keyboard button, translated by
  DeepSeek through the key broker, falling back to ML Kit on the device
  (Apple's Translation framework on iOS).
- **⋮ › Address** looks a place up and shows its address in another language,
  with its own address-language preference; it pauses the conversation and
  changes no conversation or voice settings. iOS uses Apple Maps; Android
  uses the system `Geocoder`, which usually returns one match, has no map,
  and resolves landmarks less reliably.
- Translating a photo from the camera button in the text field: take one
  or choose one, and ML Kit reads its text on the device (Vision on iOS)
  and adds it as a typed turn. The Latin, Chinese, Japanese, Korean and
  Devanagari models are bundled, so it works offline and without Play
  services.
- The paired live on-device network fallback is iOS/macOS only: Apple's Speech
  and Translation frameworks have no Android equivalent for streaming
  on-device ASR plus translation. Android keeps the ML Kit fallback for typed
  text and uses Soniox or Voxtral for speech; see
  [../README.md](../README.md#engines).
- iOS/macOS now has an Offline Languages screen to prepare full speech and
  bidirectional translation models. Its explicit offline **Input language** is
  selected in that settings screen; the conversation has no speaker prompt.
  The Swift paired path identifies the selected languages online and can use
  fixed-language local recognition after actual network loss. Swift Automatic
  instead saves only Your language, discovers the partner online with Soniox,
  and keeps its persistent incoming stream while outgoing text translation uses
  the discovered target. It has no default target while unknown. The newest
  three completed waiting turns receive visible, silent backfill; older ones
  offer Translate. Completed history retains its own targets when the partner
  changes. An established partner changes only after two distinct agreeing final
  source segments, and runtime context resets after ten minutes of inactivity.
  Automatic does not promise unrestricted offline detection. Android has the
  same Automatic rules but no on-device engine, so offline it waits for the
  network in either mode.
  It also has an Offline Voice Library with 54 Kokoro presets in 8 languages,
  including 5 Japanese voices, from one 92,022,138-byte shared download. Voice
  selections are saved per language, independently of conversation targets.
  Original Soniox remains the default online voice; downloaded voices run locally
  without a cloud or Apple system-voice fallback. Recognition and text translation
  still require separate language downloads. These Swift-app features don't
  change Android: spoken output still uses Soniox and needs internet, and the
  ML Kit typed/photo fallback remains as before. See the
  [offline setup and testing limits](../README.md#offline-conversations-ios--macos).
  The iOS Release app excludes device-QA screens, fixture recordings, and demo
  launch modes; its regression tests and validation reports stay in the repository.
- Swipe a turn in the transcript, or long-press it, to delete it. Long-press
  also offers Edit, which fixes a misheard transcript and translates it
  again; in face-to-face, long-press one of your own lines.
- Optional sign-in with Google (Credential Manager; the counterpart to Sign in
  with Apple on iOS) or an emailed code, and Lively Pro through Google Play
  Billing. The Google button needs `-PlivelyGoogleClientId=<OAuth web client
  ID>` (or the same line in `~/.gradle/gradle.properties`) and is hidden
  without it; see the
  [broker's setup](../Server/key-broker/README.md#sign-in-with-apple-and-google). The
  broker checks Play purchases with the Play Developer API
  ([Server/key-broker](../Server/key-broker/README.md#google-play-subscriptions)).
  The Pro screen keeps both plans and Subscribe in view, yearly first with
  what it saves. A used-up free day opens it in place of an alert, with
  sign-in offered for the larger account allowance. Hosted live translation defaults to five minutes a day signed out and 30 signed in. The broker returns and enforces the assigned limits.
- The languages change from the conversation: tap a language tag in
  face-to-face, or the pair button over the transcript.
- After a couple of conversations of four turns or more, asks once for a
  Google Play review (`model/ReviewPrompt.kt`).
- The welcome tour, 60 languages with each reader's prompts in their own
  language, Simplified → Traditional Chinese on the device, dark mode, edge to
  edge, predictive back, themed icon, TalkBack labels, right-to-left halves for
  Arabic, Hebrew, Persian and Urdu readers, and Space to start and stop on a
  hardware keyboard.

Android 10 (API 29) and later. Lively stops listening when it goes to the
background, as on iOS.

## Build and run

Open `android/` in Android Studio, or:

```bash
cd android && ./gradlew :app:installDebug
```

The key broker URL is `https://lively.cautela.hk`; override it with
`-PlivelyKeyBrokerUrl=…` (empty means Soniox needs a key in Settings).

### Launch options

The iOS launch arguments are intent extras here:

```bash
adb shell am start -n sh.ian.lively/.MainActivity --ez LivelyDemo true --ez LivelyDemoAutoPlay true
```

| Extra | Does |
|---|---|
| `LivelyDemo` | Plays a scripted conversation through the real pipeline, without a key. Sign-in accepts any email and the code 123456, and Continue with Google signs in without Google. Pro shows sample prices. |
| `LivelyDemoAutoPlay` | Starts the demo when the conversation appears. |
| `LivelyOnboarding` | Shows the welcome tour on every launch. |
| `LivelyLimit` | Opens the Lively Pro screen for a used-up free day, without the broker. |
| `LivelyAudioFile PATH` | Debug builds: plays a 16-bit WAV into the app instead of the mic. |
| `LivelyDropout "AT,FOR"` | Debug builds: blackholes the network FOR seconds, AT seconds in. |
| `LivelySlowConnect SECONDS` | Debug builds: holds up each connection attempt, so a second one races it. |
| `LivelyPathChange AT` | Debug builds: reports a network change AT seconds in. |
| `LivelyRegion CODE` | Debug builds: stands in for being in that country, for Set from location. |

To try real audio on an emulator, render the test conversation and hand it
to the app:

```bash
python3 Tools/probe/make_conversation.py /tmp/conv
adb push /tmp/conv/conversation.wav /data/local/tmp/conv.wav
adb shell run-as sh.ian.lively sh -c 'mkdir -p files && cp /data/local/tmp/conv.wav files/'
adb shell am start -n sh.ian.lively/.MainActivity -e LivelyAudioFile /data/user/0/sh.ian.lively/files/conv.wav
```

## Tests

```bash
./gradlew :app:testDebugUnitTest          # JVM: turns, translation, Soniox tokens, broker client
./gradlew :app:connectedDebugAndroidTest  # on a device or emulator: onboarding, demo, settings, sign-in, Pro, languages
```

GitHub Actions runs the unit tests, lint and a minified release build on
every change under `android/`.

## Release

`./gradlew :app:bundleRelease` makes the Play bundle. Put the upload key in
`~/.gradle/gradle.properties` as `livelyKeystore`, `livelyKeystorePassword`,
`livelyKeyAlias` and `livelyKeyPassword`; without them, release builds are
signed with the debug key so they can be tried locally. The version code is a
UTC timestamp (`yyMMddHH`), or `-PlivelyBuildNumber=…`.

A push to `main` that changes `android/` uploads automatically: after the tests
pass, `.github/workflows/android.yml` builds the signed bundle and
`Tools/release/play-upload.mjs` sends it to Play's internal testing track (the
counterpart of the iOS TestFlight workflow). It needs the repository secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
`ANDROID_KEY_PASSWORD` and `PLAY_SERVICE_ACCOUNT` (a service account's JSON key
with "Release to testing tracks" on the app). The app must already exist in Play
with one bundle uploaded by hand. Until its first release has been reviewed, set
the repository variable `PLAY_RELEASE_STATUS` to `draft`. Two pushes within the
same UTC hour get the same version code, and Play rejects the second.

The Android package remains `sh.ian.lively` when the Apple app moves to
`hk.cautela.lively`. Play keeps the product IDs below, which match the
broker's `PLAY_PRODUCT_IDS`. Apple uses `hk.cautela.lively.pro.*` products
and a separate `APP_STORE_PRODUCT_IDS` allowlist; its account migration does
not change Play products or `PLAY_PACKAGE_NAME`.

Before Pro works on Android:

1. In Play Console, create the subscriptions `sh.ian.lively.pro.monthly` and
   `sh.ian.lively.pro.yearly`, each with one auto-renewing base plan.
2. For the paywall experiment, add `sh.ian.lively.pro.weekly` and
   `sh.ian.lively.pro.yearly_trial`, each with an auto-renewing base plan.
   Add the acquisition offer `free-week` to the latter, with one free week
   followed by the base price. The app passes the selected eligible offer token to Play.
3. Configure the broker's Play service account and renewal notifications as
   described in [Paywall experiments](../Server/key-broker/README.md#paywall-experiments).

The launcher icon layers come from `Tools/icon/make_android_icon.swift`, which
draws the same bubbles as the iOS icon.

## How it maps to the iOS app

| iOS | Android |
|---|---|
| `Audio/MicCapture.swift` | `audio/MicCapture.kt` (AudioRecord, `VOICE_RECOGNITION`, 80 ms chunks) |
| `Audio/NoiseGate.swift` | `audio/NoiseGate.kt` (same thresholds) |
| `Networking/ResilientSocket.swift` | `net/ResilientSocket.kt` (OkHttp WebSockets) |
| `Networking/SonioxTranscriber.swift`, `SonioxKeyProvider.swift`, `RegionProber.swift` | `net/` files of the same names |
| `Networking/AutomaticSonioxTranscriber.swift` | `net/AutomaticSonioxTranscriber.kt` |
| `Model/AddressLocation.swift`, `Model/AddressLookupStore.swift` | `model/AddressLocation.kt`, `model/AddressLookupStore.kt` |
| `Networking/MapAddressLookupService.swift` | `net/MapAddressLookupService.kt` (system `Geocoder` in place of MapKit) |
| `Views/AddressLookupView.swift` | `ui/AddressLookupScreen.kt` |
| `Model/ListeningPromptPolicy.swift`, `Views/ListeningPromptVisibility.swift` | `model/ListeningPromptPolicy.kt`, `ui/ListeningPromptVisibility.kt` |
| `Networking/RealtimeTranscriber.swift`, `Translator.swift` | `net/RealtimeTranscriber.kt`, `net/MistralTranslator.kt`, `net/BrokerTranslator.kt`, `net/OnDeviceTranslator.kt` |
| `Model/ConversationStore.swift` | `model/ConversationStore.kt` |
| `Networking/SonioxSpeaker.swift` | `net/SonioxSpeaker.kt` (OkHttp WebSocket) |
| `Audio/SpeechPlayer.swift` (AVAudioEngine) | `audio/SpeechPlayer.kt` (AudioTrack; no shared audio session to coordinate) |
| `Model/Account.swift`, `Pro.swift` | `model/Account.kt`, `model/Pro.kt` (Play Billing) |
| `SignInWithAppleButton` in `Views/AccountView.swift` | `support/GoogleSignIn.kt` (Sign in with Google, Credential Manager) |
| `Support/Keychain.swift` | `support/Stores.kt` (Keystore-sealed preferences, kept out of backups) |
| `Model/LocationLanguages.swift` (Core Location, MapKit) | `model/LocationLanguages.kt`, `support/RegionLocator.kt` (LocationManager, Geocoder) |
| `NLLanguageRecognizer` | `model/LanguageDetector.kt` (script counting, then `TextClassifier`) |
| Vision text recognition (`Support/TextRecognizer.swift`) | `support/TextRecognizer.kt` (ML Kit, a model per script) |
| `StringTransform("Hans-Hant")` | ICU `Transliterator("Hans-Hant")` |
| `Views/*` | `ui/*` |

Store reviewers can use the dedicated demo email and code supplied privately
in the store review notes. This uses the same optional Account sign-in screen
and shared broker as iOS; ordinary users still receive random emailed codes.
See the [broker review-account setup](../Server/key-broker/README.md#store-reviewer-account).
