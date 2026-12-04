# Autonomous Web Testing Agent

An agent that tests a web app black-box, like a careful human tester: it reads a one-page product brief, drives a real browser as each user role, reports deduplicated findings with a replay script for each, logs every decision, action and model call, and remembers what it learned for the next run. It may use the browser, the console, network traffic and the brief; never the app's source code, database or logs.

Targets: **ERPNext** (sales, stock and accounting; 3 roles, cross-module workflows) with 13 seeded defects, its **v2** build, and **OpenProject** as the second app.

## Run it (one command)

Needs Docker (Compose v2.20+), about 8 GB free RAM, free ports 8080 and 8081, and an Anthropic API key. Works on macOS (Intel or Apple Silicon), Linux and Windows.

```bash
cp .env.example .env              # put your key in ANTHROPIC_API_KEY=
docker compose run --build --rm agent     # = demo; --build keeps the image in step with the code
```

| Mode | What it does | Cost, time |
|---|---|---|
| `demo` (default) | Starts ERPNext and OpenProject with the evaluation's data, runs the agent once on ERPNext v1, writes `runs/demo/<run>/summary.html` (QA-lead summary) and `index.html` (run viewer with every step and screenshot) | ≤ $5, ~20 min (+ ~10 min on first start) |
| `reproduce` | Recomputes every number below from the shipped runs, answer keys and hand triage; redraws the charts; rebuilds every run's report | $0, ~1 min |
| `full` | Re-runs the whole evaluation (v1, v2, OpenProject, ~25 runs) into `runs/rerun-<date>/`, then replays and reports | ~$60, ~6 h |

`reproduce` recomputes every number from the shipped replay results, so it matches the tables exactly; it does not re-test the replays. `reproduce --replays` re-runs them against the apps (hours); v1's replays were recorded with a bug that was fixed before v2, so re-running them gives different replay numbers than the reported ones.

Use a mode with `docker compose run --build --rm agent reproduce`. Options: `demo --target openproject`, `demo --snapshot v2`. Stop everything with `docker compose down`.

## Results

Sonnet 5.5, $5 and 25 minutes per run in every configuration; mean [min-max]; every finding triaged by hand against the seeded answer key. Full tables, charts and discussion: [docs/evaluation.md](docs/evaluation.md).

| ERPNext v1 (3 runs each) | Recall | Precision | Replay reproduces | Journey coverage | Cost / run | Cost / valid finding | Time |
|---|---|---|---|---|---|---|---|
| **Agent, warm** | **56%** [46-62] | 100% | 36% | 78% | $2.94 | **$0.39** | 5.1 min |
| Agent, cold | 44% [38-46] | 100% | 12% | 93% | $4.34 | $0.77 | 9.3 min |
| Naive (one prompt) | 8% | 100% | 33% | 19% | $1.08 | $1.08 | 2.6 min |
| Scripted crawler | 15% | 55% | 99% | 0% | $0 | $0 | 7.8 min |

- **ERPNext v2** (4 defects fixed, 4 new), 2 runs each: warm **46%** recall vs cold 35%, precision 100% for both, replays 75% vs 45%. Warm re-checked the fixed tax defect from memory and correctly did not report it again.
- **OpenProject** (second app, 8 seeded defects), 2 runs each: transfer (only the 2 generic lessons from ERPNext) **75%** recall vs cold 69%, precision 94% vs 100% (one duplicate report, no false positives), replays 69% vs 50%, but at higher cost ($2.13 vs $1.73 per run). One transfer run found a defect no cold run did; the ranges overlap, so carry-over is small.

![Recall vs cost per run](eval/results/recall_vs_cost.svg) ![Learning curve](eval/results/learning_curve.svg)

**Where it loses.**
- **v1 replays were mostly broken (12-36%)** by a bug in our replay recording: ERPNext's form fields have no accessible names, and steps another role did first were left out. Fixed before v2 (where 45-75% reproduce), so v1 and v2 replay numbers come from different replay code.
- **Small samples:** warm and cold ranges overlap; the warm advantage is consistent but not statistically established.
- **Learning is not monotonic:** the third warm run got fast and cheap ($1.68) and covered only 56% of the journeys.
- **New defects:** on v2 it found 1 of the 4 new defects (in a cold run); memory steers it toward what it has seen.
- **Cost:** the crawler is free and finds more problems in raw numbers, just not the business-logic ones.

## Seeded bugs and ground truth

All of it is in [`eval/ground-truth/`](eval/ground-truth/README.md), written outside the repo while the agent ran (so it could never see it) and moved in afterwards:
- **Answer keys:** `erpnext/answer-key.md` (17 seeded bugs; 13 active in v1 and 13 in v2, of which 4 were fixed and 4 added in v2) and `openproject/answer-key.md` (8 bugs). Each bug: what it is, how to reproduce it, severity, the line of the brief it breaks, and which versions have it.
- **How they were planted** (`seed.py`, `seed.rb`) on the clean baseline to build the `v1` / `v2` snapshots in `targets/`.
- **Verification** (`verify/`): every bug checked as the real test users, with scripts, logs and screenshots.
- **Hand triage** (`triage/`): the verdict on every finding of every evaluation run (seeded bug, real but unseeded, false positive or duplicate), which recall and precision are computed from.

## Evaluation runs and what the agent retained

Every evaluation run is in `runs/`, one folder per run with its trace (`trace.jsonl`), findings and replays, screenshots, run viewer (`index.html`) and one-page QA summary (`summary.html`).

| Folder | What it is |
|---|---|
| `runs/eval/` | **ERPNext v1**: the four configurations, 3 runs each (`warmup_0` then `warm_1-3`, `cold_1-3`, `naive_1-3`, `crawler_1-3`) |
| `runs/eval-v2/` | **ERPNext v2**: `warm_1-2` (continuing from v1's memory) and `cold_1-2` |
| `runs/eval-op/` | **OpenProject**, the second app: `transfer_1-2` (starting from the generic lessons learned on ERPNext) and `cold_1-2` |

**What the agent retained** is saved inside each warm and transfer run's folder:
- `memory_before/` and `memory_after/`: the agent's memory at the start and end of that run: `generic.md` (lessons for any app), `<app>.notes.md` (where things are and how to do them in this app) and `<app>.recheck.md` (defects it reported before, to re-check next time).
- `memory_diff.md`: what changed during the run, in plain text. Example: [`runs/eval/warm_3/memory_diff.md`](runs/eval/warm_3/memory_diff.md).

Cold, naive and crawler runs have no memory folders: they retain nothing by design. The memory at the end of each chain is the `memory_after/` of its last run (`runs/eval/warm_3`, `runs/eval-v2/warm_2`, `runs/eval-op/transfer_1` and `transfer_2`).

## Design decisions (details and trade-offs: [docs/decisions.md](docs/decisions.md), D1-D12)

- Own thin loop on the Vercel AI SDK, so the trace schema, per-step cost and the budget stop are first-class; every action states its phase and intent.
- The harness, not the model, decides when a run may finish: every journey in the brief must be completed or shown blocked with evidence (D7).
- Page snapshots are compacted and sent as diffs on the same page (D8, D9); stale ones are cleared from context.
- Replays are structured data run by a generic runner (exit 0 fixed / 1 defect present / 2 broken), with role+name or attribute locators and a multi-role full history (D1, D12).
- Memory is plain Markdown, bounded and diffable, with every entry citing the run and step it came from; generic lessons are kept apart from app notes, which is what transfers (D5).
- Reproducible state: every run starts from a restored database snapshot, shipped in `targets/`.

## Known limits

- Replay checks can't express visual or layout defects, and a full multi-role replay can take minutes.
- New runs need hand triage before recall and precision can be computed (`full` produces runs, replays and reports, not scores).
- The seeded data is anchored to 2026-27 (ERPNext fiscal years); runs after 2027 may hit "no fiscal year" errors.
- First start takes about 10 minutes and both apps need about 8 GB of RAM.

## More

[Architecture](docs/architecture.md) · [Development and local runs](docs/development.md) · [Evaluation and results](docs/evaluation.md) · [Design decisions](docs/decisions.md)
