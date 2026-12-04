# S6: a free model in the job

Ollama v0.40.17 (MIT, `LICENSE` read at the tag) on `ubuntu-latest` (4 CPUs, 15 GB, no GPU), three
open-weight models with their license layers read: `granite4:micro` and
`qwen3:4b-instruct-2507-q4_K_M`, `qwen3:1.7b` (all Apache-2.0). Each ranks the S3 candidates of the
four dogfood PRs, twice: in the graph's order and reversed, so a model that echoes its input fails.

## Inputs

`inputs/pr-<n>.json`: the PR's full diff (tests included, from `bwhtech/helpdesk_mobile`) and the
candidates with chains from `spikes/s3/results/pr-<n>-dispatch.json`.

## Run

`probe.yml` was `.github/workflows/s6-probe.yml` on the `s6-probe` branch, run 47374722211: attempt 1
cold, attempt 2 with both caches warm. It downloads the release tarball (1.5 GB, SHA-256 checked),
keeps `bin/ollama` and the CPU libraries (78 MB, 27 MB cached), restores the model from the Actions
cache or pulls it, then runs `rank.mjs` against `/api/chat` with a JSON schema whose `ranking`
items are an enum of the candidate ids, temperature 0, seed 0, `num_ctx` 8192.

## Results

| Model | Size | Pull, cold | Restore, warm | Prompt tok/s | Output tok/s | #92 graph | #92 reversed | Ready to #92 ranked, warm |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| granite4:micro | 2.1 GB | 5 m 31 s | 19 s | 70 to 117 | 12 to 19 | login, settings | login, settings | 34 s |
| qwen3:4b-instruct-2507 | 2.5 GB | 8 m 27 s | 18 s | 21 to 46 | 5 to 8 | login, settings | login, settings | 44 s |
| qwen3:1.7b, no thinking | 1.4 GB | 3 m 36 s | 8 s | 52 to 85 | 14 to 24 | login, settings | settings, login | fails |

All four PRs in both orders took 2 m 9 s (granite), 4 m 24 s (qwen3 4b) and 2 m 54 s (qwen3 1.7b)
warm. Every ranking was identical in the cold and the warm attempt. Findings:
`docs/research/notes/ai_drivers.md` section 9.
