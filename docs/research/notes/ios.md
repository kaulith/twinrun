# iOS simulator (v2)

Experiments on an own simulator `twinrun-ios` (iPhone 17, iOS 27.0 runtime build 24A434, Xcode 27.2
build 27B52, macOS 27.2.1 on an M-series Mac), 2026-12-05. Spike files in `spikes/s10` to `s12`.

## 1. Readiness (S10)

- Creation and boot: `simctl create` then `simctl bootstatus -b`, first boot 42 s; a warm
  shutdown and boot of the same device 5 to 6 s. Booting with `simctl` does not open
  Simulator.app; screenshots (`simctl io screenshot`) and Maestro work headless.
- A new device takes the host's language and region: `AppleLanguages` was `(en-IN, en-GB)` and
  `AppleLocale` `en_IN` on this Mac. A CI runner differs, so both are pinned
  (`simctl spawn <udid> defaults write -g AppleLanguages -array en-US`, `AppleLocale en_US`) and
  read back with `defaults read`.
- Status bar: `simctl status_bar <udid> override` with `--dataNetwork wifi --wifiMode active
  --wifiBars 3 --cellularMode notSupported --batteryState charged --batteryLevel 100
  --operatorName ''`; read back with `status_bar list`. On Xcode 27.2 `--time` takes only an ISO
  instant with fractional seconds (`2026-01-01T06:30:00.000Z`); `12:00`, a local time with no
  zone and `...:00Z` without fractions are refused with "Invalid, non-ISO date/time string",
  though `simctl help` still says any string. The instant renders in the simulator's time zone,
  which is the host's: `12:00:00.000Z` showed 5:30 on this IST Mac. So the instant is computed
  from the host's offset and the read back (`Time: 12:00`) asserted. The screenshot showed 12:00,
  full Wi-Fi, a charged battery, no carrier.
- The status bar override is lost on a shutdown and boot (read back empty); appearance, content
  size, contrast, language, locale and reduce motion survived it. Readiness runs after each boot.
- `simctl ui <udid> appearance light`, `content_size large`, `increase_contrast disabled`, each
  read back by the same command with no argument. Accessibility state that can change pixels is
  readable from `simctl spawn <udid> defaults read com.apple.Accessibility` (`ReduceMotionEnabled`,
  `DarkenSystemColors`, `GrayscaleDisplay`, `InvertColorsEnabled`, all 0 on a new device) and
  `com.apple.UIKit` (`UIPreferredContentSizeCategoryName`).
- Fingerprint (`spikes/s10/ready.sh`): runtime and its build, device type, Xcode build, screen
  pixels (`simctl io enumerate`, 1206x2622), host time zone, clock, battery, appearance, content
  size, contrast, languages, locale, reduce motion. iOS has no animation scales to pin.
- Drift: `simctl ui appearance dark` after readiness, then a read-only check: the fingerprint
  differed only in `appearance dark`, so it is caught.
- Not pinned: time zone (the host's; in the fingerprint, as on Android) and the device clock
  (relative times follow the host clock, as S1 found on Android).
- During the reboot test the simulator's PosterBoard (wallpaper) process crashed 10 s after it
  started (`PosterBoard-2026-12-05-233943.ips`, parent `launchd_sim`), and macOS showed its crash
  dialog to the user. The run went on; screenshots after it were normal. Readiness avoids reboots.
- Over the whole session (2026-12-05 23:37 to 2026-12-06 01:32) the booted `twinrun-ios` wrote 81
  crash reports from its own system services, none from the app under test: `AppIntentsLiveEntityService`
  25 (`EXC_BREAKPOINT`, recurring every few minutes while booted), `intelligencetasksd` 25, and one
  each of PosterBoard, `tccd`, `chronod`, `intelligenceflowd`, `UsageTrackingAgent`,
  `SettingsSearchReindexService` and `dtdeviceinfod` (the last at an erase and boot). The first came
  before any twinrun code ran in the simulator. macOS shows a crash dialog for these on the host.
  Work stopped there for the user's call (item 38 waits on it).
- Item 37 (`twinrun device ready --udid`): ready in 3 s on a booted device, 31 s from an erase
  (boot wait included, the host's `en_IN` replaced); `simctl ui appearance dark` after it, then
  `device check`: `inconclusive: appearance dark, expected light`, exit 2.

## 2. Backend routing (S11)

- The simulator has no proxy setting of its own. A probe built for the iphonesimulator SDK and
  run with `simctl spawn` printed `CFNetworkCopySystemProxySettings()`: the host's settings,
  scoped to `en0`. Every guide found changes the Mac's system proxy
  ([alwold](https://alwold.com/posts/using-mitmproxy-with-ios-simulator/),
  [Tooploox](https://tooploox.com/intercept-network-traffic-with-mitmproxy-in-ios-simulator),
  [Expo](https://docs.expo.dev/troubleshooting/proxies/)), which is all or nothing for the host
  and, on a developer's Mac, a system change twinrun must not make.
- `http_proxy` and `HTTPS_PROXY` in the process environment (`SIMCTL_CHILD_` prefix) are ignored
  by CFNetwork: the request went direct.
- A small dylib injected with `SIMCTL_CHILD_DYLD_INSERT_LIBRARIES` interposes
  `CFNetworkCopySystemProxySettings`, `SCDynamicStoreCopyProxies` and
  `SCDynamicStoreCopyProxiesWithOptions`, answering with `TWINRUN_PROXY` (host:port) from the
  environment (`spikes/s11/proxy.c`). With it the probe's HTTPS request reached mitmproxy as a
  CONNECT; nothing changed outside that process. Plain HTTP to `neverssl.com` also reached it
  (connection cancelled under `connection_strategy=lazy`, as intended with no upstream).
- CA: `simctl keychain <udid> add-root-cert ~/.mitmproxy/mitmproxy-ca-cert.pem` exited 0; the
  probe's `https://example.com/` then answered 200 through mitmproxy (before it, "certificate for
  this server is invalid"). The trust lands in the simulator's own
  `data/private/var/protected/trustd/private/TrustStore.sqlite3`.
- Maestro's `launchApp` does not pass `SIMCTL_CHILD_` variables to the app (it launches through
  XCUITest): with it, sign in reached no mock. `simctl launch` with them does: the app process
  carries the dylib and the proxy. So twinrun launches the app, and a flow never calls
  `launchApp` or `stopApp` on iOS (section 3).
- Dogfood iPhone app at `478c111` (2026-12-06), mock `addons/replay.py` on a port the OS gave
  (D53), the Android `dashboard.har` (shared data layer), backend host `dev.localhost`: sign in by
  API key through `spikes/s11/sign_in.yaml`, dashboard rendered with its data ("Hi,
  Administrator", 8 open, 8 overdue); 8 requests served, 0 misses, 0 upstream connections (`server
  connect` never in the mitmdump log). ATS was no obstacle: the app's URLs stay `https`, only the
  proxy hop is local.
- An unsigned build (`CODE_SIGNING_ALLOWED=NO`) failed sign in with "No site URL configured":
  the app keeps its credentials in the Keychain, and an unsigned simulator app cannot write it.
  Xcode's default ad hoc signing for the simulator ("Sign to Run Locally", no team, no
  certificate) fixes it; `codesign -dv` reads `Signature=adhoc`.
- Fail-closed: through the same injected process, `https://dev.localhost/api/method/not.recorded`
  got the mock's 404 and a backend miss line; `www.apple.com`, `example.org` and
  `http://example.net` got 404 too; 0 upstream connections. `example.com` answered 200 without
  reaching the mock: the probe had fetched it directly before the dylib existed, and
  `URLSession.shared` served it from its cache. A fresh install clears that cache for an app.
- Not covered: networking outside the app's process (a `WKWebView`'s web content process,
  `ASWebAuthenticationSession`, background `URLSession` transfers run by `nsurlsessiond`). Those
  follow the host's settings and go upstream; an app signing in through OAuth in a web view is
  not fail-closed on iOS.

## 3. Maestro on iOS (S12)

- Maestro CLI 2.11.0 ran on the iOS 27 simulator with no setup: `stopApp`, `launchApp`,
  `assertVisible`, `takeScreenshot` on Settings passed. 29 s for that four step flow, about 20 s
  of it the XCTest driver starting each run; `maestro hierarchy` took 13 s.
- A wrong identity (`assertVisible: Ranking`) fails with Maestro's `Assertion is false: "Ranking"
  is visible`, exit 1, as on Android (D15).
- The overridden clock is not in Maestro's iOS hierarchy (`assertVisible: "12:00"` fails while the
  screenshot shows 12:00; the 185 KB hierarchy has no "12:00"). D23's clock assertion cannot run
  on iOS; the status bar is checked by `simctl status_bar list` after the capture instead.
- `openLink: "App-prefs:General"` opened Settings at its root, not General; a system app's own
  URL handling, not a Maestro limit. The dogfood's `helpdesk://` link is the real test.
- The hierarchy is JSON with `accessibilityText`, `text`, `resource-id`, `bounds` in points
  (402x874 for 1206x2622 pixels, scale 3), `selected`. D46's labels need the point to pixel
  scale.
- Maestro's docs: simulators only, `.app` builds only, no physical devices
  ([iOS support](https://docs.maestro.dev/get-started/supported-platform/ios)); simulator offline
  behaviour cannot be tested reliably ([known issues](https://docs.maestro.dev/troubleshooting/known-issues)).
- Dogfood (through the mock, app launched by `simctl launch` with the proxy variables):
  - Deep link: Maestro's `openLink: helpdesk://ticket/0253` raises iOS's "Open in “Helpdesk”?"
    dialog; `tapOn: "Open"` then hit the ticket's own "Open" status pill behind it, and
    `rightOf: "Cancel"` matched nothing. `simctl openurl` opens the link with no dialog. So twinrun
    opens a screen's deep link itself, and the flow holds only the identity assertion and
    `takeScreenshot`: ticket detail ("Ticket ID") passed in 12 s.
  - Committed flow (`openurl helpdesk://tickets`, then the Android flow's `tapOn: "\\d+"` index 0):
    reached ticket 0255 in 16 s. 0255 is not in the HAR; its two GETs were logged as backend
    misses and the detail came from the app's cache, as on Android (item 25's device run).
  - Wrong identity (`Ranking`, selected) on ticket detail: `Assertion is false: "Ranking", selected
    is visible`, exit 1, 27 s.
- Text entry, learnt on the sign-in screen:
  - `hideKeyboard` fails on iOS; tapping a label works instead.
  - A tap puts the cursor where it lands, so `eraseText` left ".io" of the default URL;
    `longPressOn` the field puts it at the end. Point taps (`point: "90%,41%"`) focused nothing.
  - A `SecureField` takes `inputText`, but iOS keeps the secure field's dots and its keyboard out
    of screenshots, so the captures looked empty; the hierarchy showed 14 dots for the 13
    character secret (the driver types the first character, then "remaining text: eplay-secret";
    whether one character doubled is not settled; the replay ignores headers).
  - The keyboard covers "Sign in"; the keyboard's `done` key submits through the field's
    `onSubmit`. After sign in iOS may offer to save the password; `tapOn: "Not Now"` optional.
- Maestro's hierarchy does list the status bar for a third party app (`12:57 AM`, Wi-Fi, battery)
  but with the real time, not the override: the screenshot shows 12:00. D55 stands: the clock is
  read back from `simctl`.

## 4. Building base and head (S13)

Probe kaulith/twinrun#16 (`spikes/s13/ios-build-probe.yml`, run 47553085067, 2026-12-05) on
`macos-26`: macOS 26.7.2, 3 cores, 7 GB. The dogfood iPhone app at `478c111` (base) and `1aacc98`
(head), each in a detached worktree: `xcodegen generate`, then `xcodebuild build -sdk
iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO` into its
own derived data path.
- Base 405 s cold: the Gradle prebuild (`:shared:embedAndSignAppleFrameworkForXcode`) took 6 m 8 s,
  most of it the Gradle distribution and Kotlin/Native's LLVM download. Head 76 s (Gradle 46 s)
  with those warm. A `~/.konan` and Gradle cache (as D52) is what brings base near head.
- The `.app` packs with `ditto -c -k --keepParent` to about 8 MB a side (base 7,984,646 bytes, head
  8,004,080), small enough for Workflow A's artifact.
- No certificate is needed for the simulator, but the build must keep Xcode's default ad hoc
  signing: `CODE_SIGNING_ALLOWED=NO`, used in this probe, breaks Keychain writes (section 2).
- A new simulator on the runner took 123 s to boot; `simctl install` plus `launch` of head returned
  a PID about 2 minutes later, and `simctl io screenshot` worked. Whole job about 14 minutes, inside
  D12's 20 only with caches.
- Locally (2026-12-06, own dogfood worktrees, Gradle and Kotlin/Native warm from the user's
  machine): base 32 s, head 18 s with `xcodegen generate` and the Gradle prebuild included; an
  incremental rebuild with ad hoc signing 7 s and 4 s.

## 5. CI cost (D19)

- Standard GitHub-hosted runners, macOS included, are free in public repositories; larger
  runners are billed even there; at most five concurrent macOS jobs on Free
  ([billing](https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions)).
  The dogfood's own iOS job already runs on `macos-26`.

## 6. `twinrun run` on iOS (item 38)

Own simulator `twinrun-ios-26` (iPhone 17, iOS 26.5 23F77), 2026-12-06. `device ready --udid` read
back every pinned value on the first run; no crash report from the simulator's services during
the whole session (iOS 27's crashed while booted, section 1).
- Dogfood base `478c111`, head a local probe commit taking the podium highlight off the leaderboard
  avatars. `twinrun run --udid` built both (xcodegen, the Gradle prebuild with its daemon off,
  `xcodebuild`, `ditto`), installed each clean, signed in, captured tickets by link and leaderboard
  by flow: 204s end to end. Leaderboard changed (25,937 pixels), crop of the three avatars, labels
  `DR`, `AM`, `DA`; tickets unchanged; 0 backend misses on either side.
- Base `1aacc98` instead missed 7 leaderboard counts a side: #117 quoted the agent's email in the
  `_assign` filter after `dashboard.har` was recorded. The HAR is stale for Android too.
- iOS 26.5's software keyboard shows a ✓ where iOS 27 showed `done`, and a tap on the secret field
  left focus on the key field. `pressKey: Enter` walks the form through the app's own `onSubmit`
  chain (URL, key, secret, submit), so the sign-in flow taps no field after the URL.
- `simctl openurl` raises "Open in “Helpdesk”?" on iOS 26.5. While it shows, Maestro's hierarchy
  holds only the dialog; `tapOn: Open` with `below: "Open in .*"` hits its button (`childOf`
  matched nothing).
- The selected tab is one element with the label and `selected: true`; Android's
  `containsDescendants` shape fails on iOS.
- Maestro's hierarchy root has bounds `[0,0][0,0]`; the scale to pixels comes from the widest
  element (402 points for 1206 pixels).
- A reinstall between sides was enough for head's sign in; the simulator kept no credentials from
  base.

## 7. Crashes by side (item 39)

- A simulator app's crash report lands in the host's `~/Library/Logs/DiagnosticReports` as
  `<App>-<time>.ips`: a JSON header line (`bundleID`, `platform` 7 for the simulator) and a JSON
  body (`procPath` under `CoreSimulator/Devices/<udid>/`, `exception` type and signal, `asi` when
  the runtime leaves a message, `faultingThread`, `threads`, `usedImages` with paths). Written
  within the few seconds Maestro spends failing the next step.
- Dogfood probe (local `e33e860` on `478c111`: `launchSteps[1]` on an empty array in
  `HelpdeskApp.init()`): the faulting thread runs through `libswiftCore` first; the first frame
  whose image sits inside `Helpdesk.app` is `HelpdeskApp.init()` in `Helpdesk.debug.dylib`. The
  Swift message ("Index out of range") is not in the report (`asi` absent).
- `twinrun run` gave `inconclusive: head: the app stopped: crash EXC_BREAKPOINT (SIGTRAP) at
  HelpdeskApp.init(); sign in …: Element not found: Text matching regex: Use an API key instead`,
  exit 2, 202s.
- Apple system app crashes seen on iOS 26.5: `com.apple.family` twice right after the first boot
  (SIGABRT, uncaught exception); none on the second boot.

## 8. CI on a macOS runner (item 40)

- The reusable `build.yml` and `drive.yml` take `ios: true`: `macos-26`, artifacts
  `twinrun-build-ios` and `twinrun-drive-ios`. The drive creates an iPhone 17 simulator on the
  newest iOS runtime, boots it once for both sides, and keeps `inconclusive.png` from it on exit 2.
  mitmproxy comes from its Python package; the app bundle's `mitmdump` hangs before listening.
- The PR gets one sticky comment with a section per platform; Android's and iOS's publish jobs
  each replace only their own.
- Runner speed varies up to 1.7 times between runs. Seconds per phase, fast and slow: setup 67 /
  91, create 4 / 59, boot 70 / 140, ready 51 / 63, base install 25 / 43, sign in 178 / 305, a
  screen 50 to 204. Most of a screen is Maestro starting its XCTest runner, about 7s on a Mac. D61
  sets the job limit at 35 minutes.
- What broke on the runner and held on a Mac, each fixed by waiting for state rather than for
  time: iOS's "Open in" dialog for a deep link came late (the driver taps until the screen shows);
  "Save Password?" came after the flow's wait and covered the dashboard; the tap on "Use an API key
  instead" was taken before the app answered; the long press left the cursor inside the URL with
  no menu (the flow opens the edit menu with a second tap and selects all); the first character
  went to the previous field after Enter; the leaderboard's rows took over 30s; `simctl ui` took
  over a minute just after boot (every `simctl` call gets 300s).
- Not usable: booting while the tools install (it slowed both) and caching mitmproxy's venv (a
  `workflow_run` drive's token cannot save a cache).
- Proof: dogfood probe #130 (podium avatars), drive run 47818474885: leaderboard changed, 17412
  pixels, labels `DI` and `DE`, the same as on a Mac; tickets unchanged; 20 minutes.
