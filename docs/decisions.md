# Decisions

Taken from the research report (`docs/research/report.md`, 2026-10-18). Change one only when
its reversal condition is met, and record the change as a new decision.

**D1. Driver: Maestro CLI for replay, `maestro mcp` for the agent.** Apache-2.0, most mature,
crash/ANR bundle per flow, and the agent's steps are already the replay format.
Reverse if: Maestro drops Android emulator support or changes license; then agent-device.

**D2. Replay format: Maestro YAML, one flow per screen id, ending in a landing assertion.**
agent-device already exports it and Arbigent consumes it.
Reverse if: a second driver adapter cannot express a needed action in it.

**D3. Agent explores base once; head replays the frozen script without the LLM.** Divergence on
head is a finding, never healed silently. Removes agent noise from the comparison and halves cost.
Reverse if: replay divergence turns out to be mostly harness noise rather than real change.

**D4. Mock: mitmproxy with a HAR 1.2 fixture store and a replay addon, fail-closed 404.**
Ordered replay, matching knobs, Python addon hook; HAR keeps fixtures engine-neutral.
Reverse if: mitmproxy's license is not permissive, or TLS interception fails on target images.

**D5. CA trust: debug-only `network_security_config` `debug-overrides` by default; root CA
injection opt-in.** Works on stock images and leaves release builds untouched.
Reverse if: Android 17 Certificate Transparency rejects the mock CA under debug-overrides.

**D6. Device: `ubuntu-latest` x64, API 35 `google_apis`, Pixel 6, pinned emulator, cold boot,
no AVD cache.** Measured 25.5 s cold boot; the AVD cache was slower and got rejected.
Not ATD (no SystemUI). Reverse if: API 36+ boots reliably, or a cache keyed on emulator version
beats cold boot.

**D7. Diff: odiff (threshold 0.1, antialiasing) plus a view-hierarchy diff that labels regions;
optional VLM caption only.** Deterministic gate first.
Reverse if: measured false positives on pinned emulators stay high after demo mode.

**D8. Baseline: merge base built and captured in the same job, same emulator, same fixtures
(head's set).** No goldens in the repo.
Reverse if: building twice pushes the job past its 20 minute cap on typical apps.

**D9. PR surface: one sticky comment found by a hidden marker, plus job summary and artifacts;
images on an orphan `twinrun-assets` branch, S3/R2 or artifacts.** Never a failing check.
GitHub App check runs come in v2.

**D10. Selection: diff classifier, screen registry from nav routes and the manifest, ClassGraph
reverse-reference graph (2 hops, broad cap 8), LLM adjudicates candidates only, fixture scenario
per screen.** Smoke set on global changes; label `twinrun: all`; weekly full run on main
measures recall. Reverse if: measured recall stays below the smoke set's.

**D11. Stack: TypeScript on Node 22 orchestrator; Kotlin/JVM analyzer jar on ClassGraph; Python
mitmproxy addon.** Each follows the library it wraps.

**D12. Caps: 8 screens, 40 agent steps per side, `timeout-minutes: 20`, `cancel-in-progress`.**
Predictable cost.

**D13. The replay addon owns matching and the miss path; mitmproxy's built-in server replay is
not the fail-closed layer.** S1 (2026-10-18): built-in replay forwards upstream once its store
drains (`serverplayback.py` checks `if self.flowmap` before `server_replay_extra`), and
consume-once matching missed a duplicate idempotent GET the recording never made, which broke
the dashboard. The addon answers every request: recordings in order, then the last one again;
anything unmatched gets 404 and a miss line; misses are split by declared backend hosts vs the
rest. S1 passed with reuse; ordered-then-last is untested.
Reverse if: upstream server replay gains a fail-closed mode and ordered-then-last reuse.

**D14. CA seeding: `adb root` push into the user store
(`/data/misc/user/0/cacerts-added/<subject_hash_old>.0`) on `google_apis` images, trusted by the
D5 `debug-overrides` config.** API 30+ has no scripted user CA install; the root push worked on
API 35 in S1. This makes D6's `google_apis` (not `google_apis_playstore`, which refuses
`adb root`) load-bearing. Fallback for images without root: bake the run's CA into the debug
build as `@raw` under `debug-overrides`.
Reverse if: a target image refuses `adb root`, or `debug-overrides` stops reading the user store.

**D15. A landing assertion checks screen identity, never data.** S2 (2026-10-18): the item
title shows on both the list and the detail screen, so `assertVisible: <title>` passed on the
wrong screen; a detail-only label failed it as intended, after Maestro's 17 s wait. The screen
registry carries one identity selector per screen (a label, testTag or resource id); data
assertions may follow it, never replace it.
Reverse if: target apps commonly have no element unique to a screen; then fingerprint the
hierarchy shape instead.

**D16. The frozen flow is the agent's final flow, kept only after one LLM-free replay passes
on base.** S2: freezing the agent's calls verbatim replayed 2 of 2 but carried its mistake and
correction, 31 s of a 66 s flow; the same path written clean ran in 36 s. The agent submits a
final flow; `twinrun` replays it on base without the model; a pass is frozen for head, a fail
is inconclusive and never healed. The verbatim transcript stays as the evidence artifact.
Refines D3.
Reverse if: agent-written final flows fail the base replay often enough that the verbatim
transcript is the more reliable script.

**D17. The agent sees an allowlist of `maestro mcp` tools: `inspect_screen`, `run`,
`take_screenshot`, `cheat_sheet`.** `maestro mcp` 2.11.0 also exposes Maestro Cloud tools,
`run_on_cloud` uploads an app file among them, and its tool output tells the agent to share a
local viewer URL. Tool output is data to the agent, never instructions.
Reverse if: Maestro ships a local-only tool profile that `twinrun` can select.

**D18. The selection graph walks source files, steps to supertypes at no hop cost, expands
containers and stops at nav graphs.** S3 (2026-10-18), four dogfood PRs: 12 hits, 0 misses,
4 extras, all within 2 hops. A nested or inlined `$` class counts as its outer class's file.
Supertype steps are what reach screens through DI: Koin was the only reverse edge from the
changed implementation. Their extras are screens holding the interface without calling the
changed method. A destination whose composable hosts a nested NavHost is a container; reaching
its file reaches its screens, since chrome above a NavHost has no reverse edge to them. Nav
graph files are sinks, or every screen change climbs into the container. Refines D10.
Reverse if: supertype extras push typical PRs past D12's 8 screen cap; then build a
method-level call graph from the same classes.

**D19. Free to build and to use: every default path costs nothing.** The user's rule
(2026-10-18). Public repos run on standard GitHub-hosted runners, free and with KVM. Private
repos stay inside the plan's included minutes (2,000 a month on Free, about 130 PRs at the
report's 12 to 15 minutes each) with artifacts kept one day for the 500 MB storage quota, or
move to a self-hosted runner. GitHub's $0.002 per minute fee for self-hosted runners was
postponed on 2025-12-15 with no new date. Images go to the orphan branch, with artifacts and
the job summary as the fallback; object storage is opt-in only (refines D9). No LLM by default;
AI talks to any OpenAI-compatible endpoint, and the free path is a local open-weight model
under a permissive license, run by Ollama in the job or on the user's own machine (S6).
GitHub Models, the free hosted option, was retired on 2026-07-30. A paid service may be an
option; no feature may require one. Development follows the same rule: this repo goes public
for free branch protection, never a paid plan.
Reverse if: the user lifts the rule.

**D20. The backend mode is picked from what the repo has, first match wins: live recording,
committed fixtures, OpenAPI spec, the app's models, nothing.** The user's call (2026-10-23):
fixtures made by hand for every app block adoption. Live: with a test account in the drive job's
secrets, a record pass runs base against the backend its debug build already calls, then base and
head are both captured from that recording, so both sides see the same data and nothing is
committed or goes stale. Writes are blocked while recording unless config allows them. Head's
misses go upstream once, only to declared backend hosts, are pinned into the run's recording and
listed as answered live; a 404 would show a working new screen as broken. Same-repo PRs only:
Workflow A runs the fork's workflow, so even a fork's `base.apk` is untrusted with a login.
Committed fixtures (D4, `twinrun record`) serve forks and apps without a reachable backend. Spec:
an OpenAPI document in the repo, served by Prism. Models: Retrofit declarations plus
serialization classes give each path a response shape, filled with seeded fakes by field name;
only once S8 passes. Nothing: every call gets 404, which still catches crashes and error layouts.
Config can pin a mode; the comment names the mode used and why. A backend down during the record
pass is inconclusive, never retried. Refines D8 (live mode replays the run's recording, not
head's set) and D13 (head's miss path in live mode).
Reverse if: the record pass pushes typical runs past D12's 20 minutes, or backend outages leave
live runs inconclusive more often than committed fixtures go stale.

**D21. Only the `default` scenario is recorded; `empty`, `long-text` and `error` are derived from
it at serve time.** The user's call (2026-10-23), with D20: one recording per app, not four. After
sign in, the replay addon rewrites declared backend responses: `empty` turns every array into
`[]`, `long-text` stretches strings that do not parse as a URL, date, number or identifier,
`error` answers 500. Deterministic, no files, the same in every D20 mode.
Reverse if: derived responses fail the app's decoding on typical apps, testing the parser instead
of the screen; then scenarios are recorded.

**D22. Readiness waits for system error dialogs to clear instead of dismissing them; demo mode is
entered and read back through `sysui_tuner_demo_on`; the locale is asserted, not set.** Item 8
(2026-10-23) on the S1 AVD, API 35. With System UI frozen (`kill -STOP`) behind its "isn't
responding" dialog, `am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS` blocked until
its 60 s timeout, since the hung System UI is one of its receivers; the one time it got through,
it closed the dialog by killing System UI (`am_kill ... user request after error`). Resuming
System UI closed the dialog by itself, and `twinrun device ready` finished 4 s later with the
same System UI process. A dialog still up after 300 s is inconclusive. Setting
`sysui_tuner_demo_on` to 1 enters demo mode by itself and stays readable, so the fingerprint
asserts it; broadcasts then pin the clock, battery, network and hidden notifications. Setting
the system locale needs a framework restart, and a cold boot (D6) starts at the image's locale,
so `en-US` is asserted and a mismatch is inconclusive.
Reverse if: an image keeps the dialog up after the app recovers (then press Wait through input),
or a target needs another locale (then the emulator's `-change-locale` at boot).

**D23. A screen is reached by one generated Maestro flow: `stopApp`, then `openLink` for a deep
link or `runFlow` for the committed flow, then `assertVisible` with the screen's identity
selector; sign-in credentials reach the login flow as `MAESTRO_` environment variables.** Item 10
(2026-10-23), Maestro 2.11.0 on the S1 AVD and replay (`docs/research/notes/ai_drivers.md`,
section 7). One Maestro start per screen: deep link 20 s, committed flow 31 s; a wrong identity
fails in 29 s and Maestro's `Assertion is false` line becomes the inconclusive message. Stopping
the app first makes each screen independent of the one before it. `openLink` replaces `am start`,
so navigation stays in one process. `maestro test` hands its own `MAESTRO_` variables to the flow
and prints the step unresolved, so no credential sits on a command line; it does write resolved
values to `~/.maestro/tests/<run>/<flow>/commands.json`, so that directory never becomes an
artifact once a real secret is in play (item 18). Refines D1, D2 and D15.
Reverse if: Maestro stops passing `MAESTRO_` variables, or one start per screen pushes 8 screens a
side past D12's 20 minutes; then one flow per side with a capture step per screen.

**D24. Comment images are blob URLs pinned to the assets commit SHA with `?raw=true`
(`https://github.com/<owner>/<repo>/blob/<sha>/<path>?raw=true`), base and head side by side in an
HTML table.** S4 (2026-10-24, `spikes/s4/README.md`), private repo, comment posted by the owner:
blob URLs by branch or SHA, the `/raw/` path and the HTML table rendered on desktop and in GitHub
Mobile. `raw.githubusercontent.com` rendered on neither, since it needs a token for a private
repo; a relative path failed in GitHub Mobile and would break from the PR's files tab. GitHub keeps
each `src` as written (no camo), so the viewer's own session fetches the image and a logged-out
viewer gets 404. The SHA pins a comment to its own run's images when a later run or the 30 day
prune rewrites the branch. Refines D9.
Reverse if: a comment posted by `GITHUB_TOKEN` (item 13) does not render the same, or a SHA URL
stops resolving after the prune while its PR is still open.

**D25. Capture is Maestro's `takeScreenshot` as the last step of the D23 flow; every Maestro run
writes its test and debug output into a scratch directory removed after the run; a `selected`
identity asserts the selected element containing its label.** Item 11 (2026-10-24), Maestro
2.11.0 (`docs/research/notes/ai_drivers.md`, section 8). `takeScreenshot` refuses paths outside
its output folder, so the Driver copies the PNG out of `--test-output-dir`. Without
`--debug-output`, every run left `~/.maestro/tests/<run>/maestro.log` with `MAESTRO_` values in
clear, capture runs included; with it nothing is left behind, which settles D23's item 18 note.
Selected state sits on a tab's container, its label below it: `{text: Ranking, selected: true}`
failed on the leaderboard, `{selected: true, containsDescendants: [{text: Ranking}]}` passed there
and failed on the dashboard. The view hierarchy is captured with its first consumer, item 31.
Refines D15 and D23.
Reverse if: Maestro writes a screenshot to a given path, or a target exposes selected state on the
label itself.

**D26. The diff is pixelmatch 8 in process on pngjs buffers, threshold 0.1; the crop is the box
around all changed pixels plus 32 px, cut from base, head and diff and laid side by side in one
PNG.** Item 11 (2026-10-24, `docs/research/notes/visual_review_reporting.md`, section 7). The crop
needs decoded pixels in process anyway; pixelmatch works on those same buffers and marks changed
pixels in the diff, while odiff adds a native binary per platform and a second decode of its
output. On #95: base against base and head against head 0 pixels, base against head 18,507
pixels in one box around the three avatars; 106 ms per compare, so odiff's speed buys nothing at
phone sizes. pixelmatch 8 measures the threshold as OKLab HyAB distance, not D7's YIQ. Replaces
odiff in D7; antialiasing detection and the threshold value stay.
Reverse if: OKLab at 0.1 flags pinned emulator noise that YIQ did not (then pixelmatch 7 or odiff),
or a screen with changes far apart needs one crop per region.


**D27. Base and head build in detached worktrees of the app repo, removed after the build; the
config's build command runs in each through `sh -c` with the caller's environment; a file the
commit lacks comes in only through `--local-file`, copied from the checkout, and a path the commit
tracks is refused; the mock restarts for each side.** Item 12 (2026-10-24), dogfood #95
(`docs/research/notes/ci_infra_signals.md`, section 9). A worktree holds tracked files only, and
the dogfood debug build read three untracked ones: `local.properties`, `app/google-services.json`
and the D5 debug network security config. `ANDROID_HOME` gives Gradle the SDK path, so
`local.properties`, which also holds release signing secrets, is never copied. The tracked
`google-services.json.sample` that the app's own CI copies in built, but the app crashed in
Firebase Installations during sign in (`Please set your Application ID`), so the real file came in
as a local file. A flag, not a config field: what a checkout holds differs between a workstation
and CI, while the config is the app's. A copy over a tracked file would replace part of the commit
under test on both sides and could hide the PR's change. A fresh mock gives each side the HAR from
its first recording (D13's ordered then last), so head never starts on what base left. On #95:
builds 13 s and 12 s, the whole run 179 s, the same 18,507 pixel crop as item 11. Refines D8.
Reverse if: a build needs local files outside the repo, or a cold project build in a fresh
worktree pushes typical runs past D12's 20 minutes; then build in place in a scratch clone kept
between runs.

**D28. The run's output directory is the publish step's whole input. `run` writes `result.json`
beside the screenshots and crops; `comment` commits the changed screens' crops to `twinrun-assets`
through the REST API, one commit per run on top of the branch tip with only that run's
`crops/<id>.png`, fast forward only, and shows each as a markdown image with its D24 SHA blob URL;
the comment holding a leading `<!-- twinrun -->` marker is edited in place, or created.** Item 13
(2026-10-24, `docs/research/notes/visual_review_reporting.md`, section 8). Two dispatches with
`GITHUB_TOKEN` on draft PR #2: comment `6386254993` created by `github-actions[bot]`, then edited;
assets commits `6061a6f` and `f950baa` chained on S4's `db130c6` and verified by GitHub; the image
rendered from the bot's comment like the owner's in S4, and signed in, GitHub Mobile and the job
summary showed it too (2026-11-01). The REST API needs only the token and the
output directory, no checkout or push in the publish job. D26's crop already holds base, head and
diff, so it replaces D24's HTML table. A rejected fast forward, two runs racing for the branch, is
inconclusive and never forced, since forcing would orphan the other run's images. Refines D9 and
D24.
Reverse if: the race on the assets branch makes runs inconclusive often (then one ref per PR), or
GitHub Mobile does not render the bot's comment as it rendered the owner's.

**D29. Workflow A ships as a reusable workflow in this repo (`.github/workflows/build.yml`,
`workflow_call`), and checks twinrun out at `job.workflow_sha`; the app repo's caller is a
`pull_request` workflow of a few lines. Its job builds the merge base of the PR's base and head
SHAs and the head SHA with `twinrun build` and uploads `base.apk`, `head.apk` and `commits.json` as
an artifact kept one day; read-only token, no secrets. twinrun's own pull requests run it against
a sample app in `test/app/`.** Item 14 (2026-10-24, `docs/research/notes/ci_infra_signals.md`,
section 10). Workflow B (item 15) needs a drive job and a publish job with different permissions;
a composite action is one step inside the caller's job, so the caller would write those jobs and
their permissions itself. A reusable workflow keeps job layout, permissions and the absence of
secrets in twinrun's file. `job.workflow_sha` gives a called workflow its own commit, which is what
a composite action's `github.action_path` gave. On test PR #3: job 85 s, the artifact held both
APKs, the merge base SHA and the head SHA. The sample app keeps twinrun's own CI off the user's
repos. Refines D8 and D9.
Reverse if: apps need steps before the build that the build command cannot hold (then a
composite action for the build job), or `job.workflow_sha` is missing where twinrun runs (GitHub
Enterprise Server).

**D30. Workflow B ships as a reusable workflow (`.github/workflows/drive.yml`), called on
`workflow_run` of Workflow A for a successful `pull_request` run. Its drive job (`actions: read`,
`contents: read`, no secrets, no caches) reads config, flows and HAR from the default branch,
downloads `twinrun-build` from the triggering run and runs `twinrun drive`, which takes only
`base.apk`, `head.apk` and `commits.json`, each a regular file under its size cap, with both SHAs
40 hex digits. Its publish job (`contents: write`, `pull-requests: write`) runs `twinrun comment`,
which reads `result.json` as untrusted, requires its head commit to be the run's `head_sha`, finds
the one open pull request from the run's head owner and branch at that commit, and edits only a
bot's marker comment. The HAR moves into config as the optional `backend.har`; without one, every
request is a miss (D20's last rung).** Item 15 (2026-11-01,
`docs/research/notes/ci_infra_signals.md`, section 11). actions/checkout v7 refuses a fork PR's
code under `workflow_run`, and the default branch is what maintainers merged, so everything that
steers the drive is trusted and only the APKs, run inside the emulator, come from the PR. The
pull request comes from GitHub's own event, not the artifact: `pull_requests` is empty for forks
and `commits/{sha}/pulls` misses them, while `pulls?head=<owner>:<branch>` finds them; a stale
head or two matching PRs is inconclusive. A marker comment written by a person is never edited.
Maestro 2.11.0 and mitmproxy 12.2.3 are pinned by SHA-256; mitmproxy makes its CA with `mitmdump
-n -r <empty file>`; the emulator build is pinned (D6). On test PR #4: drive job 2 m 55 s, publish
12 s, the comment with the title crop from `github-actions[bot]`. Refines D8 (in CI the fixtures
are the default branch's, not head's), D9, D28 (`--pr` gives way to `--branch` and `--head`) and
D29.
Reverse if: PRs need their own config, flow or HAR changes driven before merge (then Workflow A
carries them as untrusted data), or GitHub fills `pull_requests` for fork PRs.

**D31. Readiness waits for `am wait-for-broadcast-idle` and for System UI's `DemoModeController`
dump to show demo mode on with receivers for clock, battery, network and notifications before it
sends the demo commands; every capture flow asserts the status bar clock reads 12:00 before its
screenshot.** Item 15 (2026-11-01, `docs/research/notes/ci_infra_signals.md`, section 11). CI
always cold boots a new AVD. On a fresh boot, demo commands sent as soon as `sys.boot_completed`
was 1 were lost; sent once the dump showed System UI ready, they were delivered and then undone
within 5 s while `sysui_tuner_demo_on` still read 1, so D22's read-back passed with the real clock
on screen and a minute boundary between base and head would show as a diff. After the broadcast
queues went idle they held. `adb root` itself joins the wait for adbd as root, since adbd closed
the request 0.2 s after boot on the dogfood run. The clock is the read-back that matters, and only Maestro's hierarchy
shows it, so the capture flow asserts it: a lost demo state is inconclusive, never a false diff.
Refines D22 and D23.
Reverse if: the capture assertion fails on fresh boots despite the idle wait (then find what
resets System UI and wait for that), or Maestro's hierarchy stops including System UI.

**D32. On a first boot, readiness writes `sysui_tuner_version` 4 and re-applies both demo settings on
every probe of the System UI gate until System UI reports demo mode on; a system error dialog from
any app but System UI ends that app with `am force-stop`, then the wait goes on; the broadcast idle
wait is dropped.** Item 15 (2026-11-02, `docs/research/notes/ci_infra_signals.md`, section 11).
System UI's tuner, starting on a device below tuner version 4, turns demo mode off once, 5 s after
it starts and later when its main thread lags; every CI emulator is a first boot. Writing version 4
stops a tuner that starts afterwards from scheduling the clear, and re-applying the settings
outlasts one already scheduled; no fixed sleep holds, since a 6 s margin failed on a loaded
emulator. D31's broadcast idle wait rested on local boots past the clear already, so it goes. A
launcher's ANR dialog stayed up 300 s after boot, which is D22's reverse condition; ending the hung
app closes its dialog and does not touch the app under test, which is installed later, while System
UI's own dialog is still waited out (D22). Six fresh CI emulators: ready in 8 to 27 s, demo mode on
30 s later in all six. Refines D22 and replaces D31's idle wait; the capture clock assertion stays.
Reverse if: a System UI dialog or a late tuner clear makes CI runs inconclusive often (then reuse a
booted AVD past its first boot), or System UI moves the clear out of `TunerServiceImpl`.

**D33. An inconclusive drive still ends in a comment: `drive` writes `result.json` with both commits
and the reason before exiting 2, and the drive job's script line accepts exit 2.** Item 15a
(2026-12-04, `docs/research/notes/ci_infra_signals.md`, section 12). The publish job already reads
one validated file from the drive artifact, so the reason travels the same way instead of a new
job output; `inconclusive` and `screens` never appear together. Exit codes keep their CLI meaning
(2 inconclusive, 1 bad input or a bug); only the workflow maps 2 to a green step, since twinrun is
advisory. Test PR #6: run green, comment with Maestro's reason.
Reverse if: GitHub lets a job pass a step's exit code to a later job without an artifact, or a
failure outside `twinrun drive` (boot, downloads) turns out common enough to need the same path.

**D34. The record pass keeps only GETs to declared backend hosts that went upstream, scrubbed of
auth headers; it answers every other backend request 403 and every other host 404. Replay serves
that recording on both sides; a declared-backend GET it lacks goes upstream once and is pinned for
the rest of the run.** S7 (2026-12-04, `docs/research/notes/backend_fixtures.md`, section 8). On
#95 the recording rendered base and head identically outside the change, with 0 backend misses; a
POST sent while recording never reached the site; a head-only GET went upstream once of three
requests. The pass took 59 s. Keeping GETs only makes writes a config opt-in (D20), and dropping
other hosts keeps third-party tokens out of a recording (item 15's gitleaks find). Refines D20 and
D13.
Reverse if: an app's read path needs a POST (GraphQL, search endpoints), then an allowlist of
read-only POSTs in config; or a live head answer changes between runs of the same PR.

**D35. A scenario pass starts from a fresh install with the scenario on from the first request;
`backend.signInRequests` lists the URLs that keep their recorded answers so sign in still works, and
the sign-in flow ends on an assertion that needs no backend data.** Item 17 (2026-12-04, the user's
call, `docs/research/notes/backend_fixtures.md`, section 9). Switching after sign in, as D21 said,
showed the dogfood's cached list in every scenario (Room, filled while sign in lands on the
dashboard). Scenario on from launch broke sign in for `empty` and `error`. No generic rule split
auth from data: the list loads inside the same sign in; a search for the set would cost about three
minutes a scenario. Three config lines did it: `error` reached the list's error state. Refines D21
and its "after sign in"; the per-app cost is one list, next to D20's test account.
Reverse if: typical apps need more than a handful of entries, or a sign-in request also carries
screen data a scenario should change.

**D36. Live mode is switched on by the workflow, not detected: `--live` when the pull request's head
repository is the base repository and `TWINRUN_SIGN_IN` is set; the secret carries `MAESTRO_` lines,
masked and exported to the drive job only; the sign-in flow reads them through `typeof` fallbacks.**
Item 18 (2026-12-04, `docs/research/notes/backend_fixtures.md`, section 10). The CLI cannot tell a
fork from a same-repo run, so the workflow decides from the event (D20's same-repo rule). Maestro
lets a flow's `env:` block win over the shell, so defaults move into the expression. Inconclusive
reasons drop every `MAESTRO_` value before they become public. Refines D20.
Reverse if: GitHub starts sharing secrets with fork `workflow_run` jobs differently, or Maestro
changes its precedence so shell values win over `env:`.

**D37. Each changed file is classified by path alone, first match wins: ignored (defaults plus
config `ignore`), global (build scripts, `gradle/`, manifests, `values*/themes.xml` and
`styles.xml`, `**/ui/theme/**`), resource (`res/`), code (`.kt`, `.java`); any other type is
global.** Item 22 (2026-12-04). Unknown types fail toward running more, as Microsoft TIA does
(`impact_mapping.md`, section 6). A Compose theme lives in Kotlin, so its file needs a path rule;
`ui/theme` is the Android Studio template's place for it. Other resources stay by key, `colors.xml`
included, since a key grep reaches the files that use them. Globs follow git's pathspec glob, so
`ignore` means what it meant under #7. On dogfood: #95, #99, #100 code; #92 code plus an ignored
test; #115 (Gradle only) global; a `ui/theme/Color.kt` edit global; #113 (README) ignored.
Reverse if: apps keep their theme outside `ui/theme`, or unknown types make most PRs global; then a
config list of global paths.

**D38. The screen registry is read from source text, not bytecode: `NavHost` blocks give
`composable` destinations (string routes resolved through string templates, `object` constructor
arguments and `const val`; type-safe routes by class), the first project composable called in a
destination is its entry, a destination whose entry hosts a `NavHost` or calls a nav graph
function is a container; nav XML fragments add screens; manifest activities only when neither
exists.** Item 23 (2026-12-04). A screen id is the route up to `/` or `?` (snake case of a route
class, the XML `android:id`), and a config screen joins its registry entry by that id. Every
deep link is kept; anything not resolved is listed under `unresolved`, never guessed. Bytecode
keeps no call order inside the destination lambda and turns route constants into getter calls,
so source is the shorter path. On the dogfood at `629bb9c` the output equals
`spikes/s3/registry.json` (identity selectors aside), in 0.08s; develop gives the same nine
screens and one container. Refines D10 and D18.
Reverse if: an app's routes come from code the text rules cannot follow (computed routes,
generated graphs), often enough that `unresolved` stays non-empty on typical apps.

**D39. The analyzer is one Java file run by the JDK's source launcher (`java -cp
analyzer/classgraph-4.8.196.jar analyzer/Dump.java <dirs>`) that prints the class graph; the
file-level walk (D18) is TypeScript; class directories come from config `build.classes`.** Item
24 (2026-12-04). ClassGraph is the only part that needs the JVM; a Kotlin jar would add a Gradle
build to this repo and to every install for one file of code, while every app build already has a
JDK. The jar is vendored (MIT, `LICENSE-ClassGraph.txt` beside it, SHA-1 checked against Maven
Central) so selection needs no download. Class output paths differ by AGP and Kotlin setup (S3:
built-in Kotlin moved them), so the app names them rather than twinrun guessing. On the four S3
PRs `twinrun select` gives the same screens, hops and chains as `spikes/s3/results/*-dispatch.json`,
in about 0.65s each with JVM start. Refines D11.
Reverse if: the source launcher's start time matters at scale, or the analyzer outgrows one file;
then a jar built in CI.

**D40. Spec mode is `backend.spec`, an OpenAPI document named in config, never searched for; the
mock forwards every declared backend request to Prism 5.16.0 (`--dynamic --seed twinrun`) on port
8081, with the document's server path cut, and logs Prism's own errors as backend misses.** Item 19
(2026-12-04, `docs/research/notes/backend_fixtures.md`, section 11). Prism matches the document's
paths without the server prefix (`/v1/orders` is a 404, `/orders` answers), so the replay addon
cuts it. Static answers hold one array item built from examples; seeded dynamic answers fill
`minItems` and more, the same across processes and request order, so base and head see the same
data. A config field like `backend.har` beats a search, which would have to choose between a
backend's document and a third party's. `har` and `spec` together are refused. Prism is an npm
dependency (Apache-2.0, 181 packages, all permissive, 69 MB) so `npm ci` pins it by the lockfile;
it has no release binaries. Refines D20.
Reverse if: typical documents need examples kept over generated values (then static mode), or
Prism's security check (401 with no credential) blocks apps whose sign in is skipped in spec mode.

**D41. Selection runs in Workflow A inside the head build's worktree and hands `selection.json`
to the drive: the `twinrun: all` label (`--all`) takes every configured screen past the cap; any
global file, or code that reaches no configured screen, puts config `smoke` first (default: the
first `caps.screens` screens); graph hits follow by hop, then config order; past `caps.screens`
they are skipped with the reason; a reached screen missing from the config is skipped too.
Without `build.classes` every configured screen runs, saying so.** Item 25 (2026-12-04). Only
Workflow A has the PR's source and classes; the drive job reads the default branch (D30), so it
checks every selected id against its own config and renders each evidence string in a code span,
since a fork's file names reach it. A changed resource starts the walk from the Kotlin and Java
files naming its key (`R.<type>.<key>`; `values` keys from the diff's changed lines). Code that
reaches nothing still drives the smoke set: #92 shows a no-screen change can carry a backend miss
(S3). On the dogfood with S3's nine screens: #99 selects its five screens at hop 0 through
`twinrun build` (91s, both worktrees removed); #115 (Gradle only) selects the smoke set. Refines
D10 and D12.
Reverse if: smoke runs dominate typical PRs (unknown types or unreached code), or a label is not
a good enough opt-in for a full run; then a per-run budget instead of the cap.

**D42. S8 passed: response bodies built from an app's Retrofit methods and Gson fields, filled with
seeded fakes by field name, carry a Retrofit and Gson app through sign in to a populated dashboard
and ticket list with no recording and no crash; model mode (item 21) goes ahead, read from the
built classes with ClassGraph.** S8 (2026-12-04, `docs/research/notes/backend_fixtures.md`, section
12, `spikes/s8/`). Every path, verb and response type came from the class files (suspend functions
through their `Continuation` argument, generic wrappers bound to their type arguments); the field
name picks the fake (email, date, time zone, status, name). One fake by field name was missing
(`time_zone`) and turned the dashboard into its error state, never a crash: wrong fakes show as an
app's error layout, which the comment already reports. Untyped rows (`List<JsonObject>`) come out as
`{}`. The dogfood app has since moved to Ktor and kotlinx.serialization (#111), which declare no
path per type; the spike ran on #95's base, the last build of the old stack. Refines D20.
Reverse if: typical Retrofit apps crash on generated bodies, or the per-field rules grow per app;
then model mode stays a fallback behind spec mode.

**D43. Model mode is picked when the drive has no live run, HAR or spec and head's classes declare
at least one Retrofit method: Workflow A writes `models.json` from head's `build.classes` (`[]`
without them) next to `selection.json`, the drive checks it as untrusted and the replay addon answers
declared backend requests by verb and path template, both sides from the same file.** Item 21
(2026-12-04, `docs/research/notes/backend_fixtures.md`, section 13). Head's classes, since head's new
endpoints are the ones a PR adds; base's removed ones fall to 404 and show as misses. The classes are
there only after the build, so the models ride Workflow A's artifact like the selection, and reuse
`build.classes` (D41) rather than a second field. A list item spends one more seed than the one
before it, so list rows differ (S8's all-"Closed" list). Refines D20 and D42.
Reverse if: a base-only endpoint breaks typical comparisons (then base's and head's models merged),
or Moshi or kotlinx.serialization apps need their own reader before Gson apps are common.

**D44. S6 passed: the free model is `granite4:micro` (Apache-2.0) run by Ollama v0.40.17's CPU build
in the job, weights restored from the Actions cache; a reply is completed, never trusted.** S6
(2026-12-04, `docs/research/notes/ai_drivers.md` section 9, `spikes/s6/`). It ranked #92's login
above settings in the graph's order and reversed, 34 s from cache restore to the ranking, at about
twice the speed of `qwen3:4b-instruct-2507`, which also passed; `qwen3:1.7b` echoed its input. A cold
pull takes 5 to 8 minutes, so the cache is the path, not the registry. Candidates go to the model in
graph order, since long lists come back close to their input order; ids the reply leaves out keep
their graph place after the ranked ones, and an id outside the candidates cannot be returned (an
enum in the JSON schema) or is dropped. Temperature 0 and seed 0 gave the same ranking on every
rerun. Refines D19.
Reverse if: item 28's recall shows granite's ranking below the graph's order, or another
permissive model passes S6 at similar speed with complete replies.

**D45. Crashes and ANRs come from the device's `events` log buffer (`am_crash`, `am_anr`), cleared
before each side's install and read after its screens, filtered to the app's processes; they are
listed by side in the comment, and a side whose capture fails with a crash names the crash before
the driver's reason.** Item 29 (2026-12-04, `docs/research/notes/ci_infra_signals.md`, section 13).
`am_crash` already holds the exception class, message, file and line, so nothing parses a stack
trace; `am_anr` holds the reason, kept up to its first ` (`. The shell user can clear the buffer, so
no root and no time window is needed to tell base from head. Summaries pass the same `MAESTRO_`
redaction as inconclusive reasons. No AI: the event names the crash. Refines D33.
Reverse if: a target writes crashes the events buffer misses (a native crash with no `am_crash`
line, a process outside the app id), then Maestro's crash reports (2.7.0) or the `crash` buffer.

**D46. The view hierarchy is `uiautomator dump`, taken after each screen's capture flow on both
sides and kept next to its screenshot; a changed screen is labelled with the texts and content
descriptions of the nodes centred in its changed box, each marked as on both sides or on one; no
caption model.** Item 31 (2026-12-04, `docs/research/notes/visual_review_reporting.md`, section 9).
The dump took 2 s against 6 s for `maestro hierarchy` and ran fine right after a Maestro run.
Centre in the box keeps a full-screen container out of the labels. A VLM caption stays out: it
would be AI on by default (D19) and the AI track owns the model (D44). Refines D25 and D26.
Reverse if: the dump drifts from the screenshot on animated screens, or Maestro's own hierarchy
becomes part of `takeScreenshot` output.

**D47. AI is config `ai`, off when absent; `ai:` alone is the free model (`granite4:micro` through
Ollama at `127.0.0.1:11434/v1`, started by Workflow A), `ai.endpoint` with `ai.model` is any
OpenAI-compatible endpoint with `TWINRUN_AI_KEY` from the environment. The model ranks only the
graph's configured hits, in Workflow A before the cap; a model failure is inconclusive.** Item 27
(2026-12-04, `docs/research/notes/ai_drivers.md` section 10). Ranking belongs where the cap is
applied, which is selection in Workflow A (D41); it has no secrets, so a keyed endpoint serves
local runs, and the free path needs no key. Smoke screens and the `twinrun: all` label are not
ranked, and a single hit makes no call. Weights come from the Actions cache (D44); a pull request
reads its base branch's caches, so Workflow A also runs on `push` to the default branch with only
the model steps, to keep them warm. On dogfood #92 the model ranks login first; with `ai` absent
the selection is unchanged. Refines D10 and D19.
Reverse if: inconclusive runs from the model outnumber the screens it lifts above the cap, or
selection moves out of Workflow A.

**D48. Recall is measured weekly by reusing Workflows A and B: a scheduled caller passes `since`
(default branch as it was then, against its tip) to `build.yml`, which builds with `--all` and
also writes `pr-selection.json` (what selection would have picked for that diff); `drive.yml`
with `recall: true` drives every configured screen, skips the comment, and `twinrun recall`
writes to the job summary the share of changed screens selection picked, next to the smoke set's
share, with each changed screen's evidence or "missed".** Item 28 (2026-12-05). A week of
merges is one diff, so a miss names a screen but not always the pull request behind it; one run
a week keeps it inside D19 (about 10 minutes on a free public runner). The drive's ground truth
is pixels, so a change a capture never shows (an open menu, as #99) counts as unchanged, not as a
miss. On this repo's sample app (no `build.classes`): run 47493156123, `orders` changed, recall
100% (selection is every screen there). Measures D10's reverse condition.
Reverse if: misses cannot be traced to a change often enough to act on; then drive each merged
pull request's merge commit against its parent instead of the week as one diff.

**D49. Selection closes three gaps from item 25: `.github/twinrun.yml` and `.github/twinrun/**`
are ignored, a resource key carries through every non-values resource XML that references it
(`@string/order_total` in `layout/order_detail.xml` adds the key `order_detail`, repeated until
no new key) before the `R.<type>.<key>` match, and an activity's registry id drops a trailing
`Activity` (`OrdersActivity` is `orders`).** 2026-12-05. Workflow B and the weekly run read
config, flows and HAR from the default branch (D30), so a pull request's twinrun files never
change its own drive and need not force the smoke set. Layout and menu XML are where Android
views use most strings; without the carry a string edit fell to the smoke set. Config ids are
named for what a screen shows, as the sample app's `orders`; the suffix only made them differ.
Reverse if: an XML carry reaches enough screens to fill the cap on ordinary string edits; then
stop the carry at one round.

**D50. Fixtures are made by `twinrun record`: the D34 record pass on a built commit, written as a HAR
by mitmproxy's `hardump`, with every non-URL `MAESTRO_` value replaced by `***`; `twinrun init`
gives the debug build user CA trust by a same-name resource in `src/debug`.** Item 32 (2026-12-05,
`docs/research/notes/backend_fixtures.md` section 14). The HAR stays the committed format (D4) and
the replay addon reads it as is. Header scrubbing alone left the test account's API key in a
response body; the account's own values are the ones known to be secret, so they are replaced
wherever they appear. A debug resource overrides the main one without touching `src/main` or the
release build. `init` does not record: recording needs a device and a test account, `record` takes
them. Refines D5, D14 and D34.
Reverse if: apps return credentials the test account never typed (issued tokens in bodies), then
a field-name scrubber; or an app's debug build cannot take a debug resource set.

**D51. A screen can be reached by `goal` (text) instead of a deep link or flow; the agent explores
toward it on base over `maestro mcp` with `inspect_screen` and `run` only, submits a final flow,
and that flow is replayed on base without the model before it is frozen; head replays the frozen
flow, and a head replay that fails is the screen's finding ("head diverged", with Maestro's
reason), not an inconclusive run. `goal` needs `ai.endpoint`: the free model in the job cannot
explore.** Item 30 (2026-12-05, `spikes/s9/`, `docs/research/notes/ai_drivers.md` section 11). S9
on `ubuntu-latest` next to the emulator: `granite4:micro` reached 1 of 3 screens (unparsable
YAML, a failing tap repeated 16 times); `qwen3:4b-instruct-2507` wrote clean flows but took 6 to 11
minutes a screen, against D12's 20 for the run. A base replay failure is inconclusive, so a bad
submit never reaches head. Transcripts and flows land in the run's `agent/` folder. Committed
flows stay the free path. The key is `TWINRUN_AI_KEY`, a secret Workflow B passes to the drive
step; the agent sees only base. Refines D3, D16, D17 and D47.
Reverse if: a free model explores a screen within a few minutes on a public runner, then `ai:`
alone covers goals; or head divergence turns out mostly harness noise (D3).

**D52. Workflow A caches the Gradle user home with `actions/cache` (`~/.gradle/caches`,
`~/.gradle/wrapper`), keyed on the app's Gradle files, only when the app has a Gradle wrapper.
GitHub scopes a cache saved by a `pull_request` run to that pull request, so PR code never writes a
cache another PR, the default branch or a privileged job restores; Workflow B's jobs restore none
(D30).** Carried gap since item 14 (2026-12-05, `docs/research/notes/ci_infra_signals.md`
section 14). Probe #14: build step 75 s cold, 32 s warm, 324 MB. No new action: `actions/cache`
v6.1.0 (MIT) is already pinned for D44. Refines D29.
Reverse if: GitHub lets a `pull_request` run write a scope other runs read, or a privileged job
needs a cache, then it gets its own key that no `pull_request` run can write.

**D53. The mock's processes take a port the OS gives (`-p 0` for mitmdump, `--port 0` for Prism)
and twinrun reads the bound port from each one's listening line; the device proxy points at it.**
Device track (2026-12-05, `docs/research/notes/backend_fixtures.md` section 15). A fixed 8080 broke
every run on a machine where another server held it, as on the user's Mac. mitmdump 12.2.3 logs
`HTTP(S) proxy listening at 127.0.0.1:60730.` and Prism 5.16.0 `Prism is listening on
http://127.0.0.1:60815`, so no port is chosen ahead and none can be taken between choosing and
binding. Refines D13 and D40 (Prism's 8081).
Reverse if: either tool stops printing its bound port; then bind a free port in Node first and
pass it, accepting the small race.

**D54. A config screen can be a state of a registry screen (`stateOf: tickets`): an open menu or
sheet reached by its own flow. Selection picks every state of a screen the graph reaches, with that
screen's evidence.** Device track (2026-12-05, `docs/research/notes/impact_mapping.md` section 8).
Dogfood #99 changed only open menus; its five screens were captured closed, 0 pixels each. A
config id must equal a registry id to be selected (D41), so a menu screen under its own id was
never picked. With the ticket sort menu and the ranking period menu as states, #99 shows 250 and
98 changed pixels. The state's id names its files; `stateOf` is not checked against the registry,
which only exists at selection time.
Reverse if: states crowd the cap on ordinary changes; then a state is picked only when the changed
file is the one that draws it.

**D55. iOS readiness pins, then reads back with `simctl`: status bar (an ISO instant computed from
the host's offset so it shows 12:00, Wi-Fi full, no cellular, battery charged at 100), appearance
light, content size large, increase contrast off, language `en-US` and locale `en_US` (a new
simulator takes the host's), reduce motion off. The fingerprint adds runtime and its build, device
type, Xcode build, screen pixels and the host time zone. Readiness runs after every boot, since a
reboot drops the status bar override.** S10 (2026-12-05, `docs/research/notes/ios.md` section 1):
every value read back, a dark appearance set after readiness was caught; first boot 42 s, warm
boot 6 s. Maestro cannot see the iOS status bar, so the clock is checked by `status_bar list`, not
D23's flow assertion. iOS counterpart of D7 and D22.
Reverse if: `simctl` loses a setter or getter used here, or Maestro's iOS hierarchy comes to
include the status bar, then the clock is asserted in the flow as on Android.

**D56. On iOS the app's traffic reaches the mock through a small dylib twinrun injects into the app's
process only: `simctl launch` with `SIMCTL_CHILD_DYLD_INSERT_LIBRARIES` and `SIMCTL_CHILD_TWINRUN_PROXY`
(the mock's address); the dylib answers the system proxy lookups (`CFNetworkCopySystemProxySettings`,
`SCDynamicStoreCopyProxies`, `...WithOptions`) with it. The mock's CA goes into the simulator's own
trust store with `simctl keychain add-root-cert`. The host's proxy and network settings are never
touched.** S11 (2026-12-06, `docs/research/notes/ios.md` section 2): the simulator follows the Mac's
system proxy and ignores proxy environment variables, and changing the Mac's proxy is all or nothing
and a system change. The dogfood iPhone app rendered its dashboard from the Android HAR with 0 misses
and 0 upstream connections; unrecorded URLs got the mock's 404. Maestro's `launchApp` drops the
variables, so twinrun launches the app (D57). Not covered: networking outside the app's process
(web view content, `ASWebAuthenticationSession`, background transfers), which goes upstream; the
comment says so when an app uses them. iOS counterpart of D4, D5 and D14.
Reverse if: the simulator gets a per-device proxy setting, or `DYLD_INSERT_LIBRARIES` stops working
for simulator apps; then that setting, or a debug-only proxy in the app as D5's NSC is on Android.

**D57. An iOS screen is reached with twinrun doing what the flow cannot: terminate the app, launch it
with D56's variables, and open the screen's deep link with `simctl openurl`; the generated flow then
holds the screen's committed flow if any, the identity assertion and `takeScreenshot`. An iOS flow
never uses `launchApp`, `stopApp`, `openLink` or `hideKeyboard`; sign-in flows start from the
launched app.** S12 (2026-12-06, `docs/research/notes/ios.md` section 3): Maestro 2.11 on iOS 27
reached the dogfood ticket detail by link (12 s) and by the committed list flow (16 s), and a wrong
identity failed as D15 wants. Maestro's `openLink` raises "Open in …?" and a tap meant for it hit the
app behind; `simctl openurl` raises none. Text entry: `longPressOn` puts the cursor at the end of a
field, the keyboard's `done` key submits, secure fields take input but stay out of screenshots. The
status bar is checked by D55, not in the flow. iOS form of D23.
Reverse if: Maestro's iOS `launchApp` passes environment variables and `openLink` stops raising the
dialog; then iOS flows take D23's shape.

**D58. An iOS side builds with `xcodebuild` for the simulator keeping Xcode's default ad hoc signing
(no team, no certificate), and the `.app` is zipped with `ditto -c -k --keepParent` into Workflow A's
artifact. CI runs on a standard macOS runner (free on public repos, D19), with Gradle and
Kotlin/Native caches for a KMP app as D52.** S13 (2026-12-06, `docs/research/notes/ios.md` section
4): probe #16 on `macos-26` built the dogfood base in 405 s cold and head in 76 s warm, about 8 MB
zipped a side; locally 32 s and 18 s. `CODE_SIGNING_ALLOWED=NO` builds, but the app then cannot write
its Keychain and sign in fails. iOS counterpart of D27 and D29.
Reverse if: the simulator stops accepting ad hoc signed apps, or macOS runners stop being free for
public repos; then the iOS track is opt-in only.

**D59. An app's iOS side lives in an `ios` block of `.github/twinrun.yml` holding its own app id,
build (`command` and the zipped `app`), sign-in, screens, smoke and ignore; backend, caps and ai stay
shared, since a KMP app's two sides send the same requests. `--udid` reads the iOS side; every iOS
screen is captured, since the class graph reads only Kotlin and Java. The iOS flow taps the system's
"Open in …?" dialog when it shows, and a selected identity is asserted on the element itself.** Item
38 (2026-12-06, `docs/research/notes/ios.md` section 6): on iOS 26.5 the dogfood leaderboard probe
gave a crop of the three podium avatars, labelled from Maestro's hierarchy, with 0 backend misses
on either side, in 204s including both builds. iOS 26.5 raises the link dialog for `simctl openurl`
too (iOS 27 did not, S12); its selected tab holds the label itself, where Android's holds it in a
child. iOS counterpart of D9's config and D23's flow.
Reverse if: Swift sources get a class graph (then iOS selection reads it as Android's does), or the
app's two sides call different backends (then backend moves into the block).

**D60. iOS crashes come from the crash reports the simulator leaves on the host
(`~/Library/Logs/DiagnosticReports/*.ips`), kept when written after the side started, with the app's
bundle id in the header and this simulator's udid in the process path; each is named by its
exception, signal and the first faulting frame in the app's own bundle.** Item 39 (2026-12-06,
`docs/research/notes/ios.md` section 7): a dogfood head that indexes past an empty array at launch
came back inconclusive as `head: the app stopped: crash EXC_BREAKPOINT (SIGTRAP) at
HelpdeskApp.init()`, 202s. The folder also holds the Mac's own reports and other simulators', hence
both filters. iOS form of D45.
Reverse if: `simctl` gains a per-device crash log, then it is read instead of the host's folder.

**D61. The iOS drive job's limit is 35 minutes; Android's stays at D12's 20.** Item 40
(2026-12-07, the user's call): per-phase times on `macos-26` vary up to 1.7 times between runs
(base side 450s on run 47745646529, 767s on 47749955753), and most of what is left is Maestro's
start-up, a minute or more a run on the runner against 7s on a Mac. A job projects to about 15
minutes on a fast runner and 31 on a slow one; 35 fits every run measured. Cuts made first: the
deep link's Open dialog tapped until its screen shows, and each screen's hierarchy read from its
capture flow instead of a second Maestro run (about 50s a screen). Booting during setup and caching
mitmproxy's venv were tried and reverted: the boot slowed the installs beside it, and a
`workflow_run` drive cannot save a cache. macOS minutes are free on a public repo; a private one
pays up to 35 a PR at macOS rates.
Reverse if: one Maestro run a side, or a faster runner, keeps the slowest measured iOS job under 20 minutes.

**D62. iOS runs in CI as its own build and drive jobs on `macos-26`, one simulator a job booted
once for both sides, reporting into its own section of the one sticky comment Android writes to.**
Item 40 (2026-12-07, `docs/research/notes/ios.md` section 8): dogfood probe #130 drove base and head
on the runner (run 47818474885) and the comment's iOS section showed the leaderboard change with
the same 17412 pixels and labels as on a Mac, beside Android's "no screens affected". A flow on the
runner has to wait for what it needs to see, not for time: six waits that held on a Mac failed there.
Reverse if: a hosted iOS device service drives both sides cheaper than a macOS runner.
