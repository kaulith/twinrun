# S7: record on base, replay both sides

Run from a checkout of the dogfood app with `app/` laid over it (config with a dashboard screen,
flows, the D5 debug network security config), the emulator made ready by `twinrun device ready`,
and a real API key in `MAESTRO_API_KEY` and `MAESTRO_API_SECRET`.

```sh
pass.sh record base.apk out/record
pass.sh replay base.apk out/base out/record/recording.flows
pass.sh replay head.apk out/head out/record/recording.flows
```

`record.py` keeps declared backend GETs only, scrubbed; `live.py` replays them and pins a backend
GET the recording lacks after one upstream call (`live.jsonl`). Findings:
`docs/research/notes/backend_fixtures.md` section 8.
