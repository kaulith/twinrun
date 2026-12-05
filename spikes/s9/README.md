# S9: a free model explores the app in the job

Can S6's free models, on `ubuntu-latest` next to the emulator, play the agent of item 30: reach a
screen over `maestro mcp` (D17 tools) and submit a flow that replays on base without the model
(D16)? Same Ollama build and models as S6, both Apache-2.0.

## Harness

- `agent.mjs`: one `maestro mcp` stdio session. The model gets three tools: `inspect_screen`,
  `run` (Maestro commands; the `appId` header is added for it, S2's first mistake) and
  `submit_flow`. An older screen's hierarchy is replaced by a placeholder when a new one is read.
  Maestro's "share the viewer URL" line is cut from tool output. After a submit, `maestro mcp`
  closes and the flow is replayed with `stopApp`, `runFlow` and the goal's landing check.
- `session.mjs`: twinrun's own device readiness, mock (the dogfood's committed HAR), install and
  sign-in, then `agent.mjs` per goal from a fresh launch.
- `goals.json`: leaderboard (one tap), ticket 0253's detail (two taps, list read), settings (one
  tap). Each landing check passed with known flows on the local AVD before the probe.
- `probe.yml` was `.github/workflows/s9-probe.yml` on the `s9-probe` branch, run 47508907436:
  dogfood `bcbe095` built in the job, API 35 emulator, one model per job, 20 steps per goal.

## Results

| Model | leaderboard | ticket detail | settings |
| --- | --- | --- | --- |
| granite4:micro | pass, 85 s, 3 steps | no submit in 20 steps, 462 s | submitted unparsable YAML (`-tapOn`), replay failed |
| qwen3:4b-instruct-2507 | pass, 366 s, 3 steps | `fetch` headers timeout (300 s) on step 4 | pass, 644 s, 4 steps |

- granite4:micro: 4 to 13 s per inspect turn, about 60 s for the turn after it. It never checks
  where it is before submitting; on the ticket goal it tapped `Open: 8` (a content description it
  read as text) twice, then, after one `tapOn: 'Resolved today'` worked, sent it 16 more times
  from the list it had opened, without inspecting.
- qwen3:4b: right taps every time and clean flows (`launchApp`, one tap), but the turn that reads a
  hierarchy (about 9.5 KB, 3,000 tokens) took 280 to 295 s with the emulator sharing the 4 CPUs;
  S6 measured 21 to 46 prompt tok/s for it alone.

## Verdict

Fail for the free path in the job: one model cannot write the flow, the other needs 6 to 11
minutes a screen against D12's 20 minutes for the whole run. The agent needs an endpoint the user
gives (`ai.endpoint`); D16's replay on base is what catches a bad submit, as granite's shows.
