# Deterministic backend state for mobile PR device testing (record/replay, mocks, seeding)

Scope: how a generic GitHub Action gives an Android emulator (later iOS simulator) realistic, repeatable backend responses for base and head runs, for any backend, with as few app changes as possible. Research date 2026-10-18. Facts below were checked against the cited page this session unless marked otherwise; anything I could not confirm is in Gaps.

## 1. Tool landscape: record/replay and mock servers compared

### Takeaway
Two tools cover the generic, out-of-process case well: mitmproxy (capture plus `server_replay` with explicit matching knobs and fail-closed unmatched handling) and WireMock (record to stubs, JSON body matching that ignores order and extra elements, scenarios for repeated requests, forward-proxy mode with its own CA). In-app VCR libraries (OkReplay) and hosted or eBPF tools (Speedscale, Keploy) do not fit a generic, no-code-change mobile action.

### Cited Findings

**WireMock**
- Recording: `POST /__admin/recordings/start` with `targetBaseUrl`, stop with `/__admin/recordings/stop`; stubs are created only when recording stops. Snapshotting (`/__admin/recordings/snapshot`) turns already received requests into stubs; to capture an external API you first add a `proxyAllTo` mapping at priority 1 — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- Default generated matching: JSON bodies use `equalToJson` with `ignoreArrayOrder` and `ignoreExtraElements` true; XML uses `equalToXml`; others `equalTo`. Headers are only matched if listed in `captureHeaders` — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- `repeatsAsScenarios` (default true): identical requests that got different responses become a Scenario replayed in order, the last response repeating after the series; `extractBodyCriteria` (`textSizeThreshold`, `binarySizeThreshold`) moves large bodies to files; `filters` select what is recorded; custom `transformers` (`StubMappingTransformer`) can rewrite stubs at record time — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- Forward proxy for devices: `--enable-browser-proxying`; HTTPS is intercepted automatically, certs signed by a root CA in `$HOME/.wiremock/ca-keystore.jks` (or `--ca-keystore`), root CA downloadable at `/__admin/certs/wiremock-ca.crt`. Unmatched requests pass through when `proxyPassThrough` is true (default); it can be set false. Docs recommend "using WireMock over HTTP to proxy HTTPS" and state the feature relies on internal Sun classes and works on OpenJDK 1.8 through 14 (possibly stale text) — [WireMock proxying](https://wiremock.org/docs/proxying/)
- Proxy stubs (`proxyBaseUrl`), low priority catch-all proxy with higher priority overriding stubs, `removeProxyRequestHeaders`, `additionalProxyRequestHeaders`; a `proxied-hostname-rewrite` transformer exists "since 4.0.0-beta.20", so WireMock 4 is in beta — [WireMock proxying](https://wiremock.org/docs/proxying/)

**mitmproxy**
- Modes: regular (HTTP proxy, port 8080), local capture (by process, Windows/Linux/macOS; Linux needs kernel 6.8+), WireGuard (userspace VPN, can capture "individual Android apps"), reverse (HTTP, HTTPS, DNS, TCP, TLS, UDP, DTLS, QUIC, HTTP/3), transparent (Linux/macOS), TUN (Linux, root or `CAP_NET_ADMIN`), upstream, SOCKS5, DNS. Docs warn some apps bypass OS proxy settings, "Android apps" being a common example; use WireGuard, local or transparent mode for those — [mitmproxy modes](https://docs.mitmproxy.org/stable/concepts/modes/)
- Server replay options: `server_replay` (flow files), `server_replay_extra` (default `forward`; choices forward, kill, 204, 400, 404, 500 for unmatched requests), `server_replay_ignore_content`, `server_replay_ignore_host`, `server_replay_ignore_port`, `server_replay_ignore_params` (list), `server_replay_ignore_payload_params` (form/multipart), `server_replay_use_headers` (list of headers that must match; default none), `server_replay_reuse` (default false: a flow is consumed once served), `server_replay_refresh` (default true: rewrites date, expiry, last-modified and cookie expiry headers), `save_stream_file` for recording; `server_replay_nopop` and `server_replay_kill_extra` are deprecated aliases — [mitmproxy options](https://docs.mitmproxy.org/stable/concepts/options/)
- Community report that `server_replay_ignore_params` given on the CLI did not take effect until set in the Options view, and that repeated `--set` kept only the last value (user report, not confirmed bug) — [mitmproxy discourse](https://discourse.mitmproxy.org/t/server-replay-ignore-params-usage/1093)

**Mockoon**
- MIT license; CLI `npm install -g @mockoon/cli`, `mockoon-cli start --data ./data-file.json`; Docker `mockoon/cli:latest`; GitHub Action `mockoon/cli-action@v3`; "The CLI supports all of Mockoon's features" incl. templating, response rules, proxy mode, OpenAPI compatibility; releases page links 9.9.0 — [Mockoon CLI](https://mockoon.com/cli/)
- Recording is started with the Record button in the GUI logs view and "will only create a route once, based on the path and HTTP method"; works best with proxy mode on — [Mockoon auto-mocking and recording](https://mockoon.com/docs/latest/logging-and-recording/auto-mocking-and-recording/)

**Prism (Stoplight)**
- Apache-2.0; mocks from OpenAPI 3.1, 3.0, 2.0 and Postman Collections; `prism proxy` validates live traffic against the spec ("check for discrepencies between your API implementation and the OpenAPI document"); json-schema-faker is a dependency; "Data Persistence" is only a roadmap item, so mocks are stateless — [stoplightio/prism](https://github.com/stoplightio/prism)

**Hoverfly**
- Apache 2.0, copyright 2025 Hoverfly Cloud, "developed and maintained by iOCO Solutions", ~2.5k stars, no archive notice — [SpectoLabs/hoverfly](https://github.com/SpectoLabs/hoverfly)
- Six modes, one active at a time: Capture, Simulate, Spy, Synthesize, Modify, Diff — [Hoverfly modes](https://docs.hoverfly.io/en/latest/pages/keyconcepts/modes/modes.html)

**Keploy**
- Apache-2.0; "uses eBPF to capture traffic at the network layer", no SDK or code changes; records API calls, DB queries (Postgres, MySQL, MongoDB) and queues (Kafka, RabbitMQ); `keploy record -c "CMD"` / `keploy test -c "CMD" --delay 10`; turns captured flows into tests and mocks; mentions time freezing for deterministic replay; no mention of mobile apps — [keploy/keploy](https://github.com/keploy/keploy)

**OkReplay (Airbnb)**
- Apache-2.0, v1.5.0, ~785 stars, no archive notice; an OkHttp `Interceptor` that serves from YAML "tapes" when a `MatchRule` matches; `TapeMode.READ_WRITE` / `READ_ONLY`; Gradle plugin tasks `pullDebugOkReplayTapes` and `clearDebugOkReplayTapes`; Espresso via `OkReplayRuleChain` and `@OkReplay`; `debugImplementation` okreplay, `releaseImplementation` noop — [airbnb/okreplay](https://github.com/airbnb/okreplay)
- Based on Betamax, itself inspired by Ruby VCR; works only for apps using OkHttpClient (mirror of README, secondary) — [codekk mirror](https://p.codekk.com/detail/Android/airbnb/okreplay)

**Polly.js (Netflix)**
- Last commit and last npm release 2023-07-20 (6.0.6); no archive notice found — [ossinsight](https://ossinsight.io/analyze/Netflix/pollyjs); [@pollyjs/utils changelog](https://classic.yarnpkg.com/en/package/@pollyjs/utils)

**Speedscale proxymock**
- Free local CLI: record (inbound and outbound as RRPair files), mock (serves outbound), replay, inspect TUI; recording remote systems and CI/CD integration require Speedscale Enterprise; unmatched requests fall through to the real system by default; setup needs an API key or registered email (docs disagree) — [proxymock CLI docs](https://docs.speedscale.com/proxymock/how-it-works/cli/); [proxymock FAQ](https://docs.speedscale.com/proxymock/getting-started/faq/); [proxymock page](https://speedscale.com/proxymock/)

**Microcks**
- Accepted as CNCF incubating project (post dated 2026-05-07); mocks from OpenAPI, AsyncAPI, gRPC/Protobuf, GraphQL, Postman, SOAP/WSDL; same contracts drive conformance tests against real services; Async Minion covers Kafka, MQTT, AMQP, WebSocket, Google Pub/Sub; stable 1.14.0 at time of post; integrates with GitHub Actions — [CNCF blog](https://www.cncf.io/blog/2026/05/07/microcks-becomes-a-cncf-incubating-project/)
- Apache-2.0 and a 1.15.0-rc1 (2026-06-22) per a third-party page only (unverified) — [dev.co](https://dev.co/testing/open-source/microcks)

Summary table (only verified cells filled; "?" = not verified this session):

| Tool | License | Runs as | Record mode | Matching control | State for repeats/writes | CI fit for generic mobile |
|---|---|---|---|---|---|---|
| mitmproxy | ? (see Gaps) | forward / WireGuard / reverse / transparent proxy | `save_stream_file` | ignore params, payload params, content, host, port; opt-in headers | ordered pop of flows unless `server_replay_reuse` | High; `server_replay_extra=404/kill` fails closed |
| WireMock | ? | standalone server, forward proxy with CA | record or snapshot to JSON stubs | equalToJson ignore order/extra; headers opt-in; filters, transformers | `repeatsAsScenarios` | High; Java runtime; HTTPS forward proxy doc caveat |
| Mockoon CLI | MIT | server, Docker, GH Action | GUI only, one route per path+method | rules | ? | Medium; good for hand-authored mocks |
| Prism | Apache-2.0 | server from OpenAPI | none (validation proxy) | spec-driven | stateless | Fallback when only a spec exists |
| Hoverfly | Apache 2.0 | proxy | Capture mode | ? | ? | Plausible; details unverified |
| Keploy | Apache-2.0 | eBPF on the backend host | record | ? | time freezing | Backend side only |
| OkReplay | Apache-2.0 | in-app OkHttp interceptor | READ_WRITE tapes | MatchRules | ? | Low; needs app code, OkHttp only |
| Speedscale proxymock | proprietary, free local | local CLI | record | ? | ? | Low; CI needs Enterprise |
| Microcks | Apache-2.0 (3rd party) | server | none (contract import) | contract-driven | ? | Spec-first teams; multi-protocol |
| Polly.js | ? | JS library | yes | ? | ? | None for native; idle since 2023 |

### Inferences
- mitmproxy's flow-pop default plus `server_replay_reuse=false` naturally replays "list, POST, list again" in recorded order; WireMock's `repeatsAsScenarios` gives the same per identical request. Both break if the app reorders or parallelizes requests differently on head than at record time.
- mitmproxy's Python addon model is the most direct place to put scrubbing, normalization and miss reporting; WireMock gives a richer stub format humans can edit. A tool can record with mitmproxy and replay with either.
- Mockoon recording (GUI, one route per path+method) collapses pagination and query variants, so it is unsuitable as the automated recorder; it fits only hand-authored fixtures.
- Prism and Microcks produce schema-valid but not realistic data; they answer "empty screen" only partially, so they are a fallback, not the default.
- Keploy captures traffic of Linux processes; it is relevant only if the tool runs the real backend in CI (mocking that backend's own DB/queues), not for capturing the app.
- Speedscale's CI restriction rules it out for an open source action.

### Gaps
- Not verified this session (prior knowledge only, confirm before publishing): mitmproxy license (believed MIT); WireMock license (believed Apache 2.0) and current stable version; Pact license and status; OkHttp MockWebServer (`mockwebserver3`) status; Betamax archive status; Charles and Proxyman licensing; Hoverfly capture `--stateful`, templating and state details; Mockoon data buckets / CRUD routes; WireMock response templating helpers and near-miss reporting.
- Latest release dates for WireMock, mitmproxy, Hoverfly, Keploy, Prism could not be read (GitHub release sections came back empty).
- Keploy OS requirements (Linux kernel, macOS via Docker) not stated on the README.
- gRPC and websocket replay specifics for mitmproxy and WireMock not researched.

## 2. Getting app traffic into the mock without app changes (Android, then iOS)

### Takeaway
Least invasive path for generic Android apps: set the Android system proxy (`adb shell settings put global http_proxy`) to the host mock and make the device trust the mock's CA. CA trust is the real obstacle: apps targeting API 24+ ignore user CAs, so either the app ships a debug-only `network_security_config` (one XML file, also bypasses pinning for that CA) or the tool injects the CA into the system store on a rooted emulator image, which on Android 14+ needs a per-boot APEX bind-mount. The emulator's own `-http-proxy` flag does not decrypt HTTPS and is not the right tool.

### Cited Findings
- Android has two mutually exclusive proxies: the Android System Proxy (app layer, HTTP/HTTPS, inspection works "with a certificate installed") and the Emulator Proxy (`emulator -http-proxy http://host:port` or `http_proxy` env var; routes all TCP; "tunnels HTTPS traffic over TCP, but this traffic is forwarded without decryption, which prevents HTTPS inspection"; no no-proxy list; no UDP). "Some apps may ignore the system's proxy settings." The doc suggests configuring the system proxy via Settings or UI Automator — [Android emulator proxy](https://developer.android.com/studio/run/emulator-networking-proxy)
- System proxy via adb: `adb shell settings put global http_proxy "<ip>:<port>"`, disable with `adb shell settings put global http_proxy :0` (third-party guides) — [Genymotion](https://rozz.genymotion.com/pages/how-to-connect-a-virtual-device-to-a-proxy.html); [Proxyman adb guide](https://proxyman.com/posts/2020-10-20-How-To-Use-Android-Debug-Bridge-(adb)-To-Install-And-Trust-Self-Signed-Certificate-To-Android-Emulators); [Requestly](https://interceptor-docs.requestly.com/interceptor/desktop-app/android-simulator-interception)
- CA trust defaults: apps targeting API 23 and lower trust system and user CAs; API 24 to 27 trust system only; API 28+ base config is `cleartextTrafficPermitted="false"` with system trust anchors only — [Android network security config](https://developer.android.com/privacy-and-security/security-config)
- `<debug-overrides>` applies only when `android:debuggable` is true and "is completely ignored" otherwise; example trusts `@raw/debug_cas`. "Trust anchors specified in debug-overrides are added to all other configurations, and certificate pinning is not performed when the server's certificate chain uses one of these debug-only trust anchors"; `overridePins` defaults true inside debug-overrides — [Android network security config](https://developer.android.com/privacy-and-security/security-config)
- The same page now has version notes for Android 15 (CT not available), Android 16 (CT opt-in) and Android 17 (CT and ECH enabled by default, plus an implicit localhost configuration) — [Android network security config](https://developer.android.com/privacy-and-security/security-config)
- Android 14 moved system CAs to the APEX path `/apex/com.android.conscrypt/cacerts`; "all of /apex is immutable"; writing `/system/etc/security/cacerts` no longer changes trust. Workaround needs root: tmpfs over `/system/etc/security/cacerts` with old certs plus the new one, then `nsenter` into `zygote`/`zygote64` mount namespaces and bind-mount it over the APEX path, and repeat for running apps; lasts until reboot; "works out of the box on all the rooted official Android 14 emulators" (Sept 2023) — [HTTP Toolkit](https://httptoolkit.com/blog/android-14-install-system-ca-certificate/)
- mitmproxy WireGuard mode can capture individual Android apps and is the documented answer for apps that ignore proxy settings — [mitmproxy modes](https://docs.mitmproxy.org/stable/concepts/modes/)
- WireMock forward proxy serves its root CA at `/__admin/certs/wiremock-ca.crt` for installation on the client — [WireMock proxying](https://wiremock.org/docs/proxying/)
- iOS simulator: `xcrun simctl keychain booted add-root-cert <path>` (Xcode 12.5+, per Proxyman); syntax `simctl keychain <UDID> <add-root-cert|add-cert|reset>`; one report of `NSOSStatusErrorDomain code=-50` depending on certificate format — [Proxyman](https://proxyman.com/posts/2021-04-17-Install-Certificate-For-iOS-Simulator-On-Xcode-12.5); [Appium forum](https://discuss.appium.io/t/help-solve-the-problem-with-mobile-installcertificate-on-ios/37216). No Apple primary doc found.

### Inferences
Ranked by invasiveness for a generic action:
1. **System proxy + debug NSC (recommended default, one small app change).** Tool sets `http_proxy` to `10.0.2.2:<port>` (the emulator's alias for the host; standard, not verified this session), pushes the mock's CA as a user CA, and the repo carries a debug-only `debug-overrides` trusting user CAs or a bundled raw CA. Works on non-rooted Google Play images, survives pinning via `overridePins`, cannot leak into release builds.
2. **System proxy + system CA injection on a rooted Google APIs image (zero app change).** Tool does `-writable-system` remount for API ≤33 or the APEX tmpfs/nsenter dance for API 34+, every boot. Fully generic but fragile across Android versions; Android 17 default CT is an open risk (see Gaps).
3. **VPN capture (mitmproxy WireGuard mode)** for apps that ignore the system proxy (likely Flutter/Dart `HttpClient`, not verified); needs a WireGuard client on the emulator, still needs CA trust.
4. **Base URL injection via build variant / instrumentation arg + `adb reverse`** pointing at a plain HTTP mock: cleanest TLS story but an app change per app, and API 28+ blocks cleartext unless NSC allows it or the Android 17 localhost rule covers it.
5. **In-app interceptor (OkReplay, MockWebServer):** most invasive and OkHttp-only; useful only as an opt-in adapter.
- Pinned production builds should never be the tested artifact; the action should build the debuggable variant so `debug-overrides` applies.
- On iOS the simulator shares the Mac's network stack, so a host proxy plus `simctl keychain add-root-cert` is the analogous path; ATS and in-app pinning (e.g. TrustKit) remain per-app concerns.

### Gaps
- Whether `<certificates src="user"/>` inside `debug-overrides` is supported is not stated on the Android page (it shows only `@raw/...`); widely used in practice but unverified here.
- Whether Android 17's default Certificate Transparency enforcement rejects MITM CAs (user or injected system) was not documented on the page; needs testing on an API 37 image.
- Whether a MITM proxy behind `-http-proxy` can still terminate TLS when the guest trusts its CA (Android docs say HTTPS is not decrypted) was not resolved.
- How iOS simulator proxying is configured headlessly in CI (host `networksetup` vs per-process env) was not researched; no Apple primary source found for `simctl keychain`.
- Emulator DNS override (`-dns-server`, hosts file) as an alternative was not verified.

## 3. Matching and determinism (dynamic fields, time, auth, images, push)

### Takeaway
Determinism comes from loose request matching (ignore auth headers, volatile query and body params, array order) combined with fail-closed handling of misses and a frozen notion of "now". Both WireMock and mitmproxy expose the needed knobs; time-relative UI ("3 hours ago"), expiring tokens, images and push need explicit handling by the tool.

### Cited Findings
- WireMock does not match headers unless listed in `captureHeaders`, and matches JSON bodies ignoring array order and extra elements by default — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- mitmproxy matching knobs: `server_replay_ignore_params`, `server_replay_ignore_payload_params`, `server_replay_ignore_content`, `server_replay_ignore_host/port`, opt-in `server_replay_use_headers`; `server_replay_refresh` (default true) rewrites date, expiry, last-modified and cookie expiry headers on replay; `server_replay_extra` chooses forward, kill or a fixed status for unmatched requests — [mitmproxy options](https://docs.mitmproxy.org/stable/concepts/options/)
- A user relied on `server_replay_kill_extra` so requests not in the replay never hit the real internet — [mitmproxy discourse](https://discourse.mitmproxy.org/t/block-or-fail-all-requests-not-in-the-replay/1475)
- WireMock `extractBodyCriteria` with `binarySizeThreshold` stores large binary bodies (images) as separate files — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- Keploy advertises time freezing for deterministic replay (server-side) — [keploy/keploy](https://github.com/keploy/keploy)
- Speedscale proxymock forwards unmatched requests to the real system by default, the opposite of fail-closed — [proxymock FAQ](https://docs.speedscale.com/proxymock/getting-started/faq/)

### Inferences
- Default matcher profile for the action: method + host + path + query minus a denylist of volatile params (`_`, `t`, `ts`, `nonce`, `cacheBuster`), JSON body with volatile keys stripped, no headers except an opt-in list (e.g. `Accept`, GraphQL `operationName` via body). Make it overridable per repo in config.
- Fail closed (`server_replay_extra=404` or WireMock `proxyPassThrough=false`) and log every miss; head-only misses are themselves a useful PR signal ("head calls `GET /api/x`, no recording").
- Time: response bodies carry absolute timestamps from record time. Either freeze the device clock to the recording's timestamp (requires root on emulator; method unverified) or rewrite body timestamps relative to replay time at record/serve time via an addon. `server_replay_refresh` only touches headers.
- Auth: replay the recorded login/token exchange so the app reaches a signed-in state; JWT `exp` claims expire, so rewrite or freeze. Browser-based OAuth (Custom Tabs) goes through the same system proxy, but a better path is skipping UI login by seeding the app's token (app-specific) or recording the token endpoint only.
- Ordering: parallel requests at startup can reach the mock in different orders; WireMock scenarios and mitmproxy pop order are per identical request, so only identical-request sequences are order-sensitive.
- Images/CDN: either record images (heavy, stored as files) or serve one placeholder per content type so screenshots differ only in layout; placeholders keep fixtures small but hide image-related regressions.
- Push (FCM) does not travel over the app's HTTP proxy path; simulate notifications via an adb broadcast or test hook rather than through the mock.

### Gaps
- How to set the emulator clock deterministically in CI (`adb shell date` with root, `settings put global auto_time 0`) was not verified.
- WireMock response templating for relative dates (e.g. `now` with offset) not verified this session.
- No primary source found on handling FCM in emulator CI; gRPC/websocket determinism not covered.

## 4. Write requests: stateful mocks vs a real ephemeral backend

### Takeaway
Recorded sequences (scenario or pop order) handle "POST then list shows it" when the head build issues the same requests in the same order; anything new needs a stateful mock or a real backend. A real backend seeded per run (docker-compose/Testcontainers) is the most faithful but is only possible when the backend is containerizable and the team supplies seed scripts, so it should be an opt-in mode, not the default.

### Cited Findings
- WireMock `repeatsAsScenarios` turns identical requests with different recorded responses into an ordered Scenario — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- mitmproxy consumes each recorded flow once unless `server_replay_reuse` is set, giving ordered replay of repeated requests — [mitmproxy options](https://docs.mitmproxy.org/stable/concepts/options/)
- Prism has no data persistence (roadmap only), so it cannot reflect writes — [stoplightio/prism](https://github.com/stoplightio/prism)
- Meticulous (web, network-stubbed PR replays) notes mutation-then-GET flows work within a single recorded session but are harder across sessions — [Meticulous network recording](https://app.meticulous.ai/docs/concepts/network-recording-and-patching)
- Keploy can mock a backend's DBs and queues, letting a real backend run in CI without its infra — [keploy/keploy](https://github.com/keploy/keploy)

### Inferences
- Tradeoffs:
  - Recorded sequences: zero infra, deterministic, any backend; brittle when the diff changes request order or adds writes; no new data can appear.
  - Hand-authored stateful mock (Mockoon/WireMock with state): handles new writes, but authoring cost per endpoint and drift from the real API.
  - Real ephemeral backend: true behaviour, writes and reads stay consistent; costs boot time, CI minutes, seed maintenance, and introduces nondeterministic IDs and timestamps that must be normalized before screenshot diffing; impossible for closed or SaaS backends.
- Recommended: default to recorded sequences with fail-closed misses; offer `backend: compose` (user provides compose file + seed command) as an opt-in mode; the proxy still sits in front to log and normalize.

### Gaps
- Testcontainers and docker-compose boot times for typical backends on GitHub-hosted runners not researched.
- Mockoon data buckets / CRUD route statefulness not verified.

## 5. Keeping recordings fresh and in sync with the API

### Takeaway
Treat fixtures as code: re-record on a schedule against staging with a test account, scrub at record time, validate stored responses against the API schema on every PR, and surface fixture age and schema drift in the PR comment. No surveyed tool does all of this end to end.

### Cited Findings
- Prism `proxy` mode checks live traffic against an OpenAPI document and flags discrepancies — [stoplightio/prism](https://github.com/stoplightio/prism)
- Microcks runs conformance tests from OpenAPI, AsyncAPI, gRPC, GraphQL contracts against real implementations, with GitHub Actions integration — [CNCF blog](https://www.cncf.io/blog/2026/05/07/microcks-becomes-a-cncf-incubating-project/)
- WireMock record-time `transformers` can rewrite stubs as they are generated (hook for scrubbing) — [WireMock record-playback](https://wiremock.org/docs/record-playback/)
- WireMock proxy can strip request headers (`removeProxyRequestHeaders`) — [WireMock proxying](https://wiremock.org/docs/proxying/)
- Grab's iOS team describes a local proxy recording API traffic during a session, feeding generated mocks, feature flag state and analytics expectations into Xcode UI tests (search snippet only; page returned 404 on fetch, unverified) — [Grab engineering](https://engineering.grab.com/ios)

### Inferences
- Refresh loop: scheduled workflow (weekly + manual dispatch) runs the same flows against staging in record mode, runs a scrubber addon, and opens a PR with the fixture diff; humans review it like code.
- Drift detection without hitting staging: validate every stored response against the OpenAPI (or GraphQL schema) operation it maps to on each PR; flag fixtures that fail or operations with no fixture. When a spec is absent, the re-record diff is the only drift signal.
- Scrubbing: drop `Authorization`, `Cookie`, `Set-Cookie`, API keys; replace emails, names, phone numbers and tokens in bodies with stable fakes (same input, same fake, so cross-references survive); run a secret scanner over fixtures as a CI gate.
- Store metadata per fixture set (recorded_at, backend version, account) and print fixture age in the PR comment.
- Base and head should replay the same fixture set (head's), so screenshot diffs isolate app changes; a PR that also edits fixtures gets that called out separately.

### Gaps
- No primary source found for a mobile team's documented re-record cadence or PII scrubbing pipeline.
- Pact (consumer contracts) as a drift guard not verified this session.

## 6. Prior art: mobile teams doing this in CI

### Takeaway
Public prior art is thin and dated: Airbnb's OkReplay (in-app VCR for Espresso), Allegro's WireMock-backed iOS UI tests (2016), library approaches like The Stubborn Network, and newer proxy-capture flows (Grab, Maestro plus Proxyman). I found no current Uber, Spotify or Shopify posts on this specific topic.

### Cited Findings
- Airbnb OkReplay: record on first run, replay from YAML tapes committed to the repo so CI can use them; Espresso/JUnit; OkHttp only — [airbnb/okreplay](https://github.com/airbnb/okreplay)
- Allegro (2016): UI tests tied to live server data break when data changes or servers are down; they use WireMock as a stub server started before the test run, which can also record stubs — [Allegro tech blog](https://blog.allegro.tech/2016/10/self-contained-UI-tests-for-ios-applications.html)
- The Stubborn Network (Swift): a `URLProtocol` injected into `URLSession` records and plays back stubs per test — [q231950/the-stubborn-network](https://github.com/q231950/the-stubborn-network)
- Mobile Automator MCP pairs Maestro with Proxyman capture, correlates UI actions and requests by timestamp, outputs Maestro YAML plus WireMock stubs, with selective mocking that sends unmocked routes to the real server — [glama listing](https://glama.ai/mcp/servers/jegriffi91/mobile-automator-mcp) (aggregator listing, unverified)
- Grab iOS: local recording proxy feeds generated mocks into Xcode UI tests (snippet only, unverified) — [Grab engineering](https://engineering.grab.com/ios)
- Meticulous (web) records sessions and stubs network on each PR, the closest analogue to the planned action on web — [Meticulous](https://app.meticulous.ai/docs/concepts/network-recording-and-patching)

### Inferences
- The industry pattern converges on: record once through a proxy or interceptor, commit fixtures, replay fail-closed in CI. The out-of-process proxy variant is the one that generalizes across frameworks and platforms.

### Gaps
- Airbnb's original OkReplay announcement post, and any Uber, Spotify, Shopify, Lyft engineering posts on mobile network fixtures, were not found in this session.

## 7. Recommended backend design for the action

### Takeaway
Default: a host-side proxy (mitmproxy, MIT per prior knowledge) in front of the emulator, CA trust via a debug-only NSC (or root injection when the repo opts out of any change), replaying committed, scrubbed fixtures fail-closed, with the same fixture set for base and head. Opt-in modes: OpenAPI mock (Prism) when no recordings exist, and a real seeded backend (compose) for write-heavy flows.

### Cited Findings
- Foundations used: system proxy and CA trust rules — [Android emulator proxy](https://developer.android.com/studio/run/emulator-networking-proxy), [Android network security config](https://developer.android.com/privacy-and-security/security-config), [HTTP Toolkit Android 14](https://httptoolkit.com/blog/android-14-install-system-ca-certificate/); replay knobs — [mitmproxy options](https://docs.mitmproxy.org/stable/concepts/options/); stub format and scenarios — [WireMock record-playback](https://wiremock.org/docs/record-playback/); spec fallback — [stoplightio/prism](https://github.com/stoplightio/prism)

### Inferences
Proposed pipeline (all inference, built on the findings above):
1. **Config** (`.github/twinrun.yml`): `fixtures: path`, `hosts: [api.example.com, cdn...]`, `match: {ignore_params, ignore_body_keys, use_headers}`, `misses: fail|forward`, `trust: nsc|root`, `backend: replay|openapi|compose`.
2. **Boot:** start mitmproxy (regular mode) on the runner with `server_replay=<fixtures>`, `server_replay_extra=404`, `server_replay_reuse` per config, ignore lists from config, plus an addon that logs misses and rewrites time fields. Boot emulator; `adb shell settings put global http_proxy 10.0.2.2:8080`.
3. **Trust:** if `trust: nsc`, push CA as user cert (debug NSC trusts it, pins bypassed); if `trust: root`, use a Google APIs image and inject into the system store (APEX bind-mount on API 34+).
4. **Run base and head** against the same fixtures; reset proxy state between runs so pop order restarts.
5. **Report:** per screen screenshot diff plus a "backend" section: head-only misses, base-only misses, fixture age, schema-validation failures.
6. **Refresh job:** `workflow_dispatch` + weekly cron in record mode against staging using repo secrets; scrubber addon; opens a fixture PR.
7. **iOS later:** same proxy; `xcrun simctl keychain booted add-root-cert`; host-level proxy config.
- WireMock is the alternate engine when teams want hand-editable JSON stubs and scenarios; the fixture format should be engine-neutral (HAR-like) to avoid lock-in.
- Out of scope for the mock: push notifications, OAuth browser flows, non-HTTP protocols; document them as limitations.

### Gaps
- Not prototyped: end-to-end timing on GitHub-hosted runners, behaviour with Flutter/React Native apps, and Android 17 CT impact. These need a spike before committing to the design.

## 8. S7: record on base, replay both sides, pin head's new GETs (2026-12-04)

Dogfood debug builds of #95 (base `3bc40b6`, head `3391968`) and a probe head (`0a87e4e`, a
local commit on top of #95 whose `siteTimeZone` also calls `get_count?doctype=HD Team`), against
`dev.localhost` on `frappe-dev-bench`, through `spikes/s7/` on the S1 AVD. Screens: dashboard,
ticket_detail by deep link, leaderboard.

- Record pass (`record.py` after `remap.py`): only GETs to declared backend hosts go upstream;
  every other backend request gets 403 and every non-backend host 404, both logged; only the
  backend GETs that went upstream are kept, as mitmproxy flows, `authorization`, `cookie` and
  `set-cookie` dropped. Base, signed in with a real Administrator key: 32 GETs kept, all 200, no
  auth header left; 98 refused, all to other hosts (81 Firebase installations, 12 Crashlytics
  settings, 5 GitHub releases); the app made no backend write on these screens.
- A write while recording: a POST `frappe.client.insert` (a ToDo) sent through the record proxy
  with the real key got 403, was logged as blocked, was not kept, and no ToDo was created on the
  site in the following minutes.
- Replay (`live.py` before `remap.py`, so keys use the URL the app asked for): base, #95 head and
  the probe head each signed in with the real key and captured from the recording. Backend
  misses: 0, 0 and 0. Record against base replay: 0 pixels on all three screens. Base against
  head: dashboard and ticket_detail 0, leaderboard 18,767 (the three avatars, as before). The
  probe's dashboard and ticket screens matched base too.
- Probe GET: requested 3 times over the probe pass (one per app process); 1 went upstream
  (`live.jsonl`, status 200) and the other 2 were served from the pin.
- Time: record pass 59 s, each replay pass 58 to 59 s, all including sign in. Recording adds one
  pass to a drive, about a minute here; D12's 20 minutes is not at risk.
- Not covered: OAuth sign in (still API key), a backend down during recording, a head-only write
  (404 with a miss line, as today), and a head GET whose live answer differs between runs.

## 9. Item 17: derived scenarios at serve time (2026-12-04)

- D21 applies a scenario after sign in, so the replay addon needs a switch it can take mid run.
  mitmdump has no runtime option API without its web UI; a request through the proxy to the
  reserved host `twinrun.invalid` (RFC 2606, never resolves) reaches the addon's `request` hook
  first, so `GET http://twinrun.invalid/scenario/<name>` sets it: 204 for a known name, 400 and no
  change otherwise, never a miss line. Anything that can reach the proxy, curl or node's plain
  `http` with an absolute URL, can send it; no dependency.
- Only declared backend responses are rewritten. `empty`: every JSON array becomes `[]`, objects
  keep their keys. `long-text`: a string with a space inside, not a date (`YYYY-MM-DD HH:MM`) and
  not a URL, is repeated five times; `Open` and `0253` stay, so enums and ids still decode.
  `error`: 500 with no body. A non-JSON body is served as recorded.
- Through mitmdump with `spikes/s1/dashboard.har` and curl: the ticket list served `{"data":[...]}`,
  then `{"data": []}`, then subjects five times over, then 500; `nope` got 400 and left `error`
  on; no miss lines.
- On the S1 AVD (dogfood #95 base, `dashboard.har`), ticket list by `helpdesk://tickets`:
  - Switched after sign in, all four scenarios looked identical to `default`. The app keeps
    tickets in Room with a TTL (`TicketDao`, `CACHE_TTL_TICKETS`) and its sign in lands on the
    dashboard, which fills that cache; the list never asked again.
  - Switched before sign in, from a fresh install: `long-text` stretched every title (wrapped to
    two lines, ellipsized on the third). `empty` and `error` failed the sign-in flow at "Resolved
    today": sign in itself reads backend lists and needs them answered.
  - So on a cache-first app whose sign in loads data, neither order reaches the list's empty or
    error state. The node client must send `Host: twinrun.invalid`; the addon matches the Host
    header, as everywhere else.
- Exempting sign in (the user's pick, 2026-12-04), tried with a scratch copy of the addon that
  keeps listed URLs on recorded answers, scenario on from a fresh install:
  - Exempt `get_logged_user`, `User/Administrator` and `HD Agent` (the requests before the first
    data request), sign-in flow unchanged: `empty` and `error` still failed at "Resolved today".
    The flow's last assertion reads dashboard data, so it fails in exactly the states a scenario
    makes.
  - Same exemptions, sign-in flow ending on the bottom navigation (`Settings`): `error` showed the
    list's error state ("Couldn't load tickets", Retry); `empty` showed the loading skeleton, still
    there 10 s later. The app's `TicketListViewModel` only leaves loading on `Success`, and its
    repository does not emit one for an empty server list on an empty cache: an app finding,
    which is what the scenario is for.
  - No generic rule picked those three: every request the sign in made, the ticket list included,
    came in the same flow. Taking all of them keeps the list on recorded data; taking the prefix
    before the first data request worked here only because the split was read by hand.
- The user's call: config lists them. `backend.signInRequests` (`92b58e9`) holds URLs without query
  on a declared host; the addon serves those as recorded in every scenario. With the dogfood's
  three and the sign-in flow ending on the bottom navigation, from a fresh install per scenario
  through the product mock: `long-text` stretched every title, `error` showed "Couldn't load
  tickets" with Retry, `empty` served `[]` and the list stayed on its skeleton (the app finding
  above, passed to the app-assurance session).
- After the app's fix (bwhtech/helpdesk_mobile#125, `distinctUntilChanged` on the agent flow), on
  develop `bcbe095` with its committed `dashboard.har` (the S1 recording), the three sign-in URLs
  kept recorded and the sign-in flow ending on the bottom navigation, from a fresh install per
  scenario (2026-12-05): `default` listed the tickets, `empty` showed "No tickets", `error`
  "Couldn't load tickets" with Retry, `long-text` stretched every title. 0 backend misses over the
  four passes, 257 to other hosts (Firebase). The ticket list deep link needs `stopApp` first, as
  the D23 flow does; on a running app it stayed on the dashboard.

## 10. Item 18: live mode in `twinrun run` and Workflow B (2026-12-04)

- Product: `addons/record.py` (S7's, unchanged in behaviour) and the live pin inside
  `addons/replay.py` (`live` option, `live.jsonl`). `drive --live` runs a record pass on base into
  a scratch `recording.flows` (removed after, never in `--out`), then base and head replay it with
  the pin on. `result.json` and the comment name the mode (`live`, `fixtures`, `none`) and list
  requests answered live per side.
- Maestro precedence, tried on the S1 AVD: a flow's `env:` block beats a `MAESTRO_` variable from
  the shell (an `assertTrue` on the value failed with the shell set). A fallback inside the
  expression works both ways: `'${typeof MAESTRO_SITE_URL === "undefined" ? "<default>" :
  MAESTRO_SITE_URL}'` (quoted, since `: ` inside breaks the YAML). So an app's sign-in flow takes
  its test account through such expressions, never an `env:` default.
- Workflow B: the reusable `drive.yml` takes an optional secret `TWINRUN_SIGN_IN`, one
  `MAESTRO_<NAME>=<value>` per line. Only when the PR's head repository is the base repository,
  a step masks each value and exports it to the job, and the drive gets `--live`; a fork PR gets
  neither and replays the committed HAR. The CLI redacts every `MAESTRO_` value from an
  inconclusive reason before it reaches `result.json` and the public comment, since Maestro's
  failure line can quote typed text.
- Local, dogfood #95 against `helpdesk-mb.fsn.frappe.cloud` with the existing Keychain key: exit 0
  in 258 s with both builds, the leaderboard avatars the only diff (18,590 pixels), 0 backend
  misses. The key was found in no output, Maestro run directory or temp file afterwards.
- The dogfood's ticket screens were bound to dev.localhost data (ticket 0253, "SLA trend demo 6");
  they became the list by deep link and the first ticket in it. On `develop`, fixtures mode 172 s,
  live mode 242 s, both exit 0.
- twinrun probe PR #9 (no secret): run green, comment says "None: every backend request got 404."
- CI, after bwhtech/helpdesk_mobile#120 merged (`ad08a77`, pin `28e843c`, secret created from the
  Keychain): same-repo probe #121 got the comment from drive run 47368290946, "Live: recorded from
  the backend on base", leaderboard 12,348 pixels (the avatar change), 0 backend misses, no line
  of that run's log holding the key or secret. Fork probe #122 (from a fork under `kaulith`,
  deleted after) got "Fixtures: the committed HAR", leaderboard 18,494 pixels. Both closed.
- Item 17's empty state rechecked on develop `ad08a77`: the ticket list still stays on its
  skeleton with 0 backend misses; sent to the app-assurance session.

## 11. Item 19: spec mode through Prism (2026-12-04)

- Prism 5.16.0 (2026-07-17): `LICENSE` in the npm tarball is Apache-2.0; its 181 installed packages
  are MIT, Apache-2.0, ISC, BSD-2/3, BlueOak-1.0.0 and 0BSD, the six with no `license` field
  (`compute-gcd`, `validate.io-*`) carry an MIT `LICENSE` file. 69 MB installed. The GitHub
  release has no assets, so it comes through npm. `npm audit` lists 8 advisories in its tree;
  Prism only listens on 127.0.0.1 for the emulator and reads the default branch's document.
- Matching, tried with curl against `prism mock` on a sample document whose server is
  `https://api.northwind.example.com/v1`: `/v1/orders` gets `NO_PATH_MATCHED_ERROR` 404, `/orders`
  answers; `__server=<url>` checks the server but still wants the path without its prefix. An
  operation with a `security` requirement and no credential gets a generated 401
  (`UNAUTHORIZED`); a bad path parameter 422; another method 405. Every generated error is
  `application/problem+json` with a `type` under `https://stoplight.io/prism/errors#`.
- Answers: static (default) gives one array item from `example` values, else `0` and `string`.
  `--dynamic --seed twinrun` gives arrays of several items (at least `minItems`) of lorem text and
  ignores examples; the same request gets the same answer, in one process and across two processes
  that asked in a different order. json-schema-faker adds random extra properties unless the
  document says `additionalProperties: false`.
- Product: `backend.spec` in config; the mock starts Prism (8081) before mitmdump, the replay addon
  sends each declared backend request it has no recording for to Prism with the longest server
  path cut, as HTTP/1.1 with a `Host` header (an HTTP/2 client's request reached Prism without one:
  first a hang, then 400), and logs Prism's generated errors as backend misses under the URL the
  app asked for. Offline through mitmdump with an HTTP/2 curl: the orders list twice, the same
  bytes; `/v1/customers` a 404 logged as a backend miss.
- Device, the sample app (`test/app`, now `GET /v1/orders` with its document at
  `test/app/openapi.yaml`) on the S1 AVD: `twinrun run --base origin/main --head HEAD` exit 0 in
  44 s, mode `spec`, head shows five orders under its title, base (no request yet) its title only,
  0 backend misses. Head against head: unchanged, 0 backend misses, 28 s. Port 8080 was held by an
  unrelated dev server, so this ran from a `dist/` whose mock port was edited to 8090; the source
  keeps 8080.
- Not covered: Swagger 2.0 `basePath`, server URL variables (`{version}`), derived scenarios (D21)
  on Prism's answers, and sign in against a document with `security`.

## 12. S8: responses from the app's models (2026-12-04)

- Target: the dogfood develop (`478c111`) uses Ktor and kotlinx.serialization since #111
  (`0d952a3`); Ktor calls build paths in code, so no declaration ties a path to a type. The spike
  ran on #95's base `3bc40b6` (Retrofit 2 and Gson), the S1 network security config laid over it,
  the zero-valued `google-services.json` from the dogfood's twinrun build command.
- `spikes/s8/Models.java` (Java 21 source launcher, ClassGraph 4.8.196 from `analyzer/`) scans the
  debug classes: interfaces whose methods carry `retrofit2.http.GET/POST/PUT/PATCH/DELETE` give the
  verb and path; a suspend function's type is the argument of its last `Continuation` parameter;
  generic wrappers (`FrappeListResponse<T>`) are bound to their arguments; Gson `@SerializedName`
  gives each key. 23 endpoints from 5 interfaces, in under a second. Lists get five items; `Map`,
  `JsonObject` and `JsonElement` get `{}`.
- Fakes by field name, seeded by a counter: email for `*email*`, `user`, `owner`, `sender`,
  `raised_by`, `commented_by`, `contact`; Frappe datetime for `*date*`, `creation`, `modified`,
  `timestamp`, `*_on`, `*_by` (so `response_by` is a date, `raised_by` an email); `UTC` for
  `time_zone`; a URL for `*_url` and `*image*`; `status` and `priority` cycle common words; people
  for `*_name`; four-digit ids for `name` and `id`; ticket-like sentences otherwise; numbers 1 to 9
  or hours in seconds.
- `spikes/s8/models.py` answers a declared backend request by verb and path template (`{x}` one
  segment, query ignored), 404 and a miss line otherwise.
- On the S1 AVD, mock on port 8090 (8080 held by an unrelated dev server), the existing sign-in
  flow with made-up keys: first pass signed in and the dashboard showed "Couldn't load dashboard":
  `time_zone` held a sentence and the app's time zone parse failed every ticket. With the
  `time_zone` rule: sign in passed (its last step asserts "Resolved today"), the dashboard showed
  "Hi, Mei", average response 4.4 hrs and resolution 3.6 hrs, the ticket list five tickets with ids,
  subjects, status and priority chips and "1w ago". 0 backend misses, the crash buffer empty on
  both passes. Sign in 49 s.
- Weak spots: every list item spends the same number of seeds, so all five tickets came out
  "Closed" and "Low" and the dashboard's Open count is 0 (the seed should key on the item index);
  dates sit a week back, so "this week" counts are 0; `_assign` is a JSON list inside a string and
  got a sentence (the app catches it); `get_list` rows are untyped and come out empty; the deep link
  `helpdesk://tickets` did nothing on a running app, so the list was opened from its tab.

## 13. Item 21: model mode in `twinrun run` (2026-12-04)

- Product: `analyzer/Models.java` (S8's generator, a list item now spending one more seed than the
  last, leading `/` dropped from paths), `Analyzer.models`, `models.json` written in head's build
  worktree next to `selection.json`, checked by `countModels` (a list of `{method, path, body}`,
  16 MB cap), mode `models` after live, fixtures and spec, `none` when the list is empty; the replay
  addon serves a declared backend request whose verb and path template match, before spec or live.
- Dogfood #95 (`3bc40b6` to `3391968`, the last Retrofit and Gson builds) from the scratch dogfood
  worktree, config with `build.classes` and no `backend.har`, develop's sign-in flow with its
  made-up key fallbacks, no `MAESTRO_` values: `twinrun run` exit 0 in 140 s, mode `models`,
  selection picked the leaderboard (hop 0), 18,574 pixels: the three avatars of the generated
  agents (ML, LM, PN), palette on base, primary on head. 0 backend misses on both sides. Mock port
  edited to 8090 in `dist/` again (8080 held by the unrelated dev server).
- Item 19's CI probe kaulith/twinrun#10 (sample app title 24 to 28 sp): drive run 47377558049 green,
  comment "Spec: answers generated from the committed OpenAPI document by Prism", orders crop,
  0 backend misses. Closed, branch deleted.

## 14. Item 32: `twinrun init` and `twinrun record` (2026-12-05)

- Debug trust: a resource in `src/debug/res/xml/` with the main one's name replaces it in the debug
  build only, which is how the dogfood app already trusts user certificates
  (`android/src/debug/res/xml/network_security_config.xml`). `init --module <dir>` copies the
  config the main manifest names and adds `debug-overrides` with system and user anchors; with no
  config it writes one plus a debug manifest pointing to it. A file already trusting, or equal to
  what it would write, is left alone; any other existing file is refused with the text to merge.
  On the dogfood it wrote nothing; on a fresh manifest it wrote both files, and a rerun nothing.
- mitmproxy 12.2.3 writes a HAR from a flows file (`mitmdump -nr <flows> --set hardump=<har>`);
  S1's `dashboard.har` went HAR to flows to HAR with 41 of 41 entries, and the replay addon reads
  either format.
- `record --commit` on dogfood develop `bcbe095` against helpdesk-mb with the Keychain key: 33
  backend GETs kept, 0 backend requests refused, 108 other-host requests refused, 158 s with the
  build. Every URL on the one declared host, GET and 200 only, no authorization or cookie header.
- The test account's API key was in a response body (`api_key` on `User/<email>`), twice. Header
  scrubbing (D34) misses that, so `record` replaces every `MAESTRO_` value in the HAR, except values
  that are URLs (`MAESTRO_SITE_URL` would otherwise star out every request URL). After it: key and
  secret 0 times in the file.
- The recording replayed through `twinrun run --base HEAD~2 --head HEAD --all` with no key in the
  environment: fixtures mode, tickets, ticket 0050 and ranking populated from helpdesk-mb data, 0
  backend misses on either side, exit 0 in 307 s.
- Found on the way: after a cold boot the AVD's Wi-Fi was on but not connected (no address, no
  route), `device ready` passed, and the app showed "No internet connection" with no request
  reaching the proxy. Readiness now enables Wi-Fi and waits up to 60 s for any route, inconclusive
  otherwise (checked: Wi-Fi disabled gave `timed out waiting for a network route on the device`
  in 60 s; a boot with Wi-Fi disabled readied in 4 s once it was enabled).

## 15. The mock on a port the OS gives, and item 17 from the S1 HAR (2026-12-05)

- `mitmdump --listen-host 127.0.0.1 -p 0` (12.2.3) logs `HTTP(S) proxy listening at
  127.0.0.1:60730.`; Prism 5.16.0 with `--port 0` logs `Prism is listening on
  http://127.0.0.1:60815`. Both bind before printing, so the line is the port (D53).
- On the S1 AVD with 8080 still held by the unrelated node server: four mock starts took 61646,
  61907, 62270 and 62546. Probe kaulith/twinrun#15 ran Prism and mitmdump the same way on CI.
- Item 17 again from `spikes/s1/dashboard.har`: that file and develop's committed
  `.github/twinrun/dashboard.har` are the same bytes (sha1 `3a46e8a5`), so the tick on develop's
  copy already stood on the S1 HAR. Rerun anyway from the spikes path on develop `bcbe095` (with
  #125), the three sign-in URLs kept recorded, sign-in ending on the bottom navigation, fresh install
  per scenario: `default` listed tickets, `empty` "No tickets", `error` "Couldn't load tickets" with
  Retry, `long-text` stretched titles; 0 backend misses, 56 to 60 to other hosts, 41s a scenario.
  Capture `~/Downloads/twinrun-ticket-list-scenarios-from-s1-har.png`.

