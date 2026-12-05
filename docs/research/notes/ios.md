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

## 2. Backend routing (S11, in progress)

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
- Open: how the app process gets the variables when Maestro or SpringBoard launches it (not
  `simctl spawn`), whether ATS lets the app reach an `http://127.0.0.1` proxy, and the dogfood
  app's dashboard through the replay addon.

## 3. Maestro on iOS (S12, in progress)

- Maestro CLI 2.11.0 ran on the iOS 27 simulator with no setup: `stopApp`, `launchApp`,
  `assertVisible`, `takeScreenshot` on Settings passed. 29 s for that four step flow, about 20 s
  of it the XCTest driver starting each run; `maestro hierarchy` took 13 s.
- A wrong identity (`assertVisible: Ranking`) fails with Maestro's `Assertion is false: "Ranking"
  is visible`, exit 1, as on Android (D15).
- The status bar is not in Maestro's iOS hierarchy (`assertVisible: "12:00"` fails while the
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

## 4. Building base and head (S13, CI half)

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
- No signing needed for the simulator; nothing secret in the build.
- A new simulator on the runner took 123 s to boot; `simctl install` plus `launch` of head returned
  a PID about 2 minutes later, and `simctl io screenshot` worked. Whole job about 14 minutes, inside
  D12's 20 only with caches.
- Local half (base and head built here, timed) not run: waits on the user's yes for xcodegen and
  the Gradle prebuild.

## 5. CI cost (D19)

- Standard GitHub-hosted runners, macOS included, are free in public repositories; larger
  runners are billed even there; at most five concurrent macOS jobs on Free
  ([billing](https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions)).
  The dogfood's own iOS job already runs on `macos-26`.
