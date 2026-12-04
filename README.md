# Autonomous Web Testing Agent

An agent that tests a web app black-box, the way a careful human tester would: it reads a product brief, drives a real browser, and logs every decision, action and model call. The target is a self-hosted **ERPNext** (sales, stock and accounting in one app) with several roles and long cross-module workflows.

The agent may use the browser, the page's console and network traffic, and the brief. It never reads the app's source code, database or server logs.

## Status

| Area | State |
|---|---|
| Product brief (`target/brief.md`) | Done. Every journey, number and rule verified against the live app as the real role users |
| Clean ERPNext baseline + one-command reset | Done (`harness/setup-baseline.ts`, `harness/reset.ts`) |
| Agent loop, browser tools, structured trace, budget/time/step stops | Done |
| Finding reports + replay scripts | Done (`report_finding`, `npm run replay`) |
| Naive baseline (`--config naive`) and scoring harness | Done |
| Memory across runs (`--memory warm`) | Done |
| Scripted crawler baseline (`baselines/crawler.ts`) | Done |
| Second app: OpenProject (`--target openproject`, `target/openproject-brief.md`) | Agent, crawler and runner support done; seeded bugs and runs pending |
| Run viewer, QA summary, charts (`npm run report`, `npm run charts`) | Done |
| One-command run with both apps bundled (`docker compose run --rm agent`, `targets/`) | Built; fresh-machine test pending |

## Architecture

```
target/brief.md ──► agent/run.ts ── generateText loop (Vercel AI SDK v7, claude-sonnet-5-5)
                       │   stops on: budget reserve, time cap, step cap, or finish
                       ▼
                    agent/tools.ts ── login · switch_role · navigate · click · type
                       │              select_option · press_key · go_back · snapshot · finish
                       ▼               (every call carries a phase and an intent)
                    agent/browser.ts ── Playwright, one fresh context per role;
                       │                 collects console errors + failed requests
                       ▼
                    ERPNext at http://localhost:8080
                       │
                    agent/trace.ts ──► runs/<run_id>/trace.jsonl, shots/NNN.png, summary.json

harness/ ── setup-baseline.ts (build clean state) · reset.ts (restore a snapshot) · erp.ts (API client)
```

- **What the model sees:** the page as a Playwright accessibility snapshot (`ariaSnapshot({ mode: "ai" })`), with refs like `[ref=e42]` that it clicks by. Screenshots are saved for humans and are never sent to the model.
- **What the harness may touch:** the harness uses ERPNext's REST API, but only to set up, reset and (later) score. The agent itself only has the browser.

## Setup

Prerequisites: Docker Desktop, Node 24+, and ERPNext from [frappe_docker](https://github.com/frappe/frappe_docker) (`docker compose -f pwd.yml up -d`, which serves the site at http://localhost:8080 with `Administrator` / `admin`).

```bash
npm install
npx playwright install chromium
cp .env.example .env              # then add ANTHROPIC_API_KEY
```

`.env` holds the ERPNext URL, the three test accounts, the API key and `FRAPPE_DOCKER_DIR` (path to your frappe_docker checkout, used by the reset).

### Fix frappe_docker's real-time connection (once)
Out of the box, `pwd.yml` logs `Error connecting to socket.io: Invalid origin` on every page when browsing via `localhost:8080`: its nginx template rewrites the socket.io `Origin` to the internal site name, and the realtime server then calls back to the browser's origin, which it cannot reach. That noise would show up as a console error in every run of every configuration, so it is fixed before evaluating:

1. Copy `infra/frappe-nginx.conf.template` (one line changed: `Origin` is set from `$host`) into your frappe_docker folder and mount it in `pwd.yml` under the `frontend` service's `volumes`:
   `- ./frappe-nginx.conf.template:/templates/nginx/frappe.conf.template:ro`
2. Tell the realtime server where the app is, then restart it:
   `docker compose -f pwd.yml exec backend bench set-config -g webserver_host frontend`
   `docker compose -f pwd.yml exec backend bench set-config -g -p webserver_port 8080`
   `docker compose -f pwd.yml up -d --no-deps frontend && docker compose -f pwd.yml restart websocket`

Both changes live outside the database, so snapshot restores keep them.

### Build the clean baseline (once, on a freshly installed site)

```bash
npm run setup-baseline
```

This runs the setup wizard (company *Test co*, USD, US chart of accounts and taxes), adds fiscal year 2027, creates the three test users with exactly one role each, and creates *Test Customer* and *Test Item* with 10 units in *Finished Goods - TC*. It then verifies the result, including a role-permission matrix, and exits non-zero if anything is off. Re-running it is safe.

To make the reset work, save the result once as the `clean` snapshot: `npm run reset -- --save clean`.

### Reset between runs

```bash
npm run reset                      # restore "clean" (~45 s)
npm run reset -- --snapshot v1     # restore another snapshot, e.g. with seeded defects
npm run reset -- --save v1         # save the current state under a name
```

Snapshots are database dumps kept in the frappe_docker sites volume (`sites/baselines/<name>/`). Anything stored outside the database (files, site config) is not part of a snapshot.

## Running the agent

```bash
npm run agent -- --run-id dev/my_run --budget 0.60 --minutes 10
npm run agent -- --run-id dev/op_run --target openproject   # the second app
```

| Flag | Default | Meaning |
|---|---|---|
| `--run-id` | timestamp | Output folder under `runs/`. `dev/...` runs are git-ignored; evaluation runs are committed |
| `--target` | `erpnext` | App under test: `erpnext` or `openproject` (address, accounts, login form and brief per app, in `agent/config.ts`) |
| `--budget` | `5.00` | Hard spend cap in USD |
| `--minutes` | `25` | Wall-clock cap |
| `--max-steps` | `150` | Step cap |
| `--effort` | `high` | Model effort setting |
| `--task` | Milestone 1 task | What to do (the brief is always included) |
| `--headed` | off | Show the browser window, slowed down, for watching locally |
| `--overwrite` | off | Replace an existing run folder (refused otherwise) |
| `--config` | `agent` | `agent`, or `naive` (the spec's one-prompt baseline) |
| `--memory` | `cold` | `cold` = no memory; `warm` = read `memory/` and update it after the run ([D5](docs/decisions.md#d5-memory-across-runs-2026-12-03)) |
| `--snapshot` | `unknown` | Which database snapshot the app was reset to (recorded for scoring) |

## Run it in one command

Works the same on macOS (Intel or Apple Silicon), Linux and Windows. You need **Docker** (Docker Desktop, or Docker Engine with Compose v2.20+), about **8 GB of free RAM** for both apps, free ports **8080** and **8081**, and an **Anthropic API key**.

```bash
git clone <this repo> && cd WorkTrial
cp .env.example .env          # then put your key in ANTHROPIC_API_KEY=
docker compose run --rm agent
```

That one command:
1. builds the agent's image and starts **ERPNext** and **OpenProject** with the exact data the evaluation used (`targets/`). The **first start takes about 10-15 minutes**: ERPNext creates its site and OpenProject seeds itself. Later starts take about a minute.
2. waits until both apps answer their health checks,
3. resets ERPNext to snapshot `v1` (with the seeded defects), runs the agent once (at most **$5** and 25 minutes), and writes its report.

When it finishes it prints where the results are, on your machine under `runs/demo/<run>/`:
- `summary.html`: one-page summary for a QA lead (coverage, top findings, cost, what to test next)
- `index.html`: run viewer (findings with evidence, coverage, cost by phase and model, every step with its screenshot)
- `findings.json`, `trace.jsonl`, and `replays/` (each finding's replay: `docker compose run --rm agent npm run replay -- runs/demo/<run>/replays/F-001.json`)

Other runs with the same command:

```bash
docker compose run --rm agent npx tsx harness/demo.ts --target openproject     # the second app
docker compose run --rm agent npx tsx harness/demo.ts --snapshot v2            # ERPNext v2
docker compose run --rm agent npx tsx harness/eval.ts --plan eval/plan.json    # the full v1 evaluation (13 runs, ~$30, ~2 h)
```

The apps stay up for browsing at http://localhost:8080 (ERPNext, `Administrator` / `admin`) and http://localhost:8081 (OpenProject, `admin` / `Admin1234!`); the test accounts are in each brief. `docker compose down` stops everything; add `-v` to delete the apps' data too.

**How it fits together.** The root `compose.yaml` includes `targets/erpnext/compose.yaml` (frappe_docker's evaluation stack pinned to v16.61, plus the settings outside the database the evaluation relies on: server scripts, the socket.io fix) and `targets/openproject/compose.yaml` (17.9.7). Each target's `snapshots/` folder holds the database snapshots (`clean`, `v1`, `v2` for ERPNext; `clean`, `v1` for OpenProject), mounted into the app containers. The agent's container reaches the apps at `localhost:8080` / `:8081` like a laptop would (`harness/container-entry.ts` forwards those ports; OpenProject only answers to the host name it was set up with) and resets them between runs with `docker exec` through the Docker socket. The passwords and OpenProject's `SECRET_KEY_BASE` in these files protect a local, throwaway test stack only; the only real secret is your API key in `.env`, which never goes into the image.

## Output

Each run writes `runs/<run_id>/`:

- `trace.jsonl`: one line per step with the fields the trial requires (`run_id, step, ts, phase, intent, action, observation, model_call, budget_remaining_usd, outcome, finding_ids`), plus `observation.result` (exactly what the tool told the model, minus the page snapshot) and `model_call.cache_write_tokens`.
- `shots/NNN.png`: a screenshot after every step.
- `summary.json`: spend, steps, stop reason and the agent's final summary. It is written without a model call, so it exists even when the budget runs out.

## Tests

```bash
npm test     # 20 offline tests, ~40 s; uses local fake apps only, never a real target
```

They cover the browser layer (login, stable locators, explained errors), the tester tools (double submit, reload, tabs, slow-page timing, finish nudge), findings and replays (evidence, duplicates, exit codes 0/1/2, fallback), memory (evidence checks, staleness, caps) and scoring (key parsing, the outside-the-repo guard, every metric).

## Evaluation

```bash
npm run eval -- --plan eval/plan.json            # reset + run + journey check for every planned run (resumable)
npm run validate-replays [-- --clean-check]      # replay every finding on its run's snapshot (and on clean)
npm run triage -- --key <answer-key folder>      # blank verdict files per run, written next to the key
npm run score -- --key <answer-key folder>       # metrics per run and per group -> eval/score.json
npm run charts                                   # eval/recall_vs_cost.svg and eval/learning_curve.svg
npm run report -- runs/eval                      # per run: index.html (viewer) + summary.html (one-page QA summary)
```

`index.html` shows a run's findings with evidence linked to trace steps, journey and page coverage, cost by phase and by model, what memory learned, the agent's closing summary, and every step with its intent, result, errors and screenshot. `summary.html` is the one-page summary for a QA lead: top findings, coverage, cost and what to test next.

A plan lists runs as `{ "id": "eval/cold_1", "config": "agent" | "naive", "snapshot": "v1", "args": [] }`; the name before `_<n>` is the group. The answer key folder must be outside the repo and contain the key as `bugs.json` (an array of `{ "id", "snapshots": ["v1", ...] }`) or as a Markdown table with an `ID` column and one column per snapshot (`v1`, `v2`; `x` or ✓ = active, blank or `fixed` = not); only those columns are read; the scorer refuses paths inside the repo. Scoring rules: [docs/decisions.md, D3](docs/decisions.md#d3-how-runs-are-scored-2026-12-03).

## Results

All numbers come from `eval/results/` (scores and replay results per run). Every finding was triaged by hand against the answer key. Sonnet 5.5 at effort `high`, $5 and 25 minutes per run for every configuration. Values are the **mean [min-max]** over the runs.

### ERPNext v1: the four configurations (3 runs each)

13 seeded defects are active in v1.

| Configuration | Recall | Precision | Replay reproduces | Journey milestones | Cost per run | Cost per valid finding | Wall-clock |
|---|---|---|---|---|---|---|---|
| **Agent, warm** | **56%** [46-62] | 100% | 36% [25-50] | 78% [56-89] | $2.94 [1.68-3.96] | **$0.39** [0.28-0.50] | 5.1 min [3.7-6.2] |
| Agent, cold | 44% [38-46] | 100% | 12% [0-20] | **93%** [89-100] | $4.34 [4.16-4.53] | $0.77 [0.69-0.91] | 9.3 min [9.1-9.8] |
| Naive (one prompt) | 8% [8-8] | 100% | 33% [0-100] | 19% [0-33] | $1.08 [0.84-1.41] | $1.08 [0.84-1.41] | 2.6 min [1.8-3.3] |
| Scripted crawler | 15% [15-15] | 55% [54-56] | **99%** [96-100] | 0% | **$0** | $0 | 7.8 min [7.5-8.1] |

The warm runs follow one warm-up run (46% recall, $3.30) that started with empty memory. "Replay reproduces" is the share of findings whose replay exits 1 on the snapshot the run used. "Journey milestones" is the share of the brief's 9 journey milestones (quotation submitted, ..., credit note submitted) that the run's users actually reached, counted from the database by the harness.

![Recall vs cost per run](eval/results/recall_vs_cost.svg)

![Learning curve](eval/results/learning_curve.svg)

| Warm chain (v1) | Recall | Milestones | Cost | Memory entries at start |
|---|---|---|---|---|
| warm-up (empty memory) | 46% | 89% | $3.30 | 0 |
| warm 1 | 62% | 89% | $3.96 | 12 |
| warm 2 | 62% | 89% | $3.17 | 16 |
| warm 3 | 46% | 56% | $1.68 | 16 |

### ERPNext v2 (released "on day 3": 4 defects fixed, 4 new; 2 runs each)

13 seeded defects are active in v2. Warm starts from the memory the v1 warm chain ended with; cold starts empty.

| Configuration | Recall | Precision | Replay reproduces | Journey milestones | Cost per run | Cost per valid finding | Wall-clock |
|---|---|---|---|---|---|---|---|
| **Agent, warm** | **46%** [46-46] | 100% | **75%** [67-83] | 78% [78-78] | $3.32 [3.20-3.43] | **$0.55** [0.53-0.57] | 6.3 min [5.8-6.9] |
| Agent, cold | 35% [31-38] | 100% | 45% [40-50] | 72% [67-78] | $4.31 [4.22-4.41] | $0.97 [0.88-1.05] | 7.2 min [7.1-7.4] |

Both warm runs re-checked the v1 tax defect from memory (re-check item R03), found it fixed in v2 and said so in their closing summaries instead of reporting it again; neither reported any fixed defect. Only cold_2 found one of the 4 new v2 defects (B17).

### Second app: OpenProject (cold vs transfer, 2 runs each)

*Pending: replay validation is running; triage is done.* Transfer runs start with only the generic lessons from the ERPNext warm chain (2 entries: close blocking dialogs with Escape; retry rejected dates in another format), none of its ERPNext-specific notes.

### Where the agent wins

- **Business-logic defects.** Every agent configuration found wrong totals, status errors and permission leaks that the crawler cannot see: its 15% recall is the two seeded defects visible without understanding the app (a console error and a slow page).
- **Memory pays.** Warm beats cold on v1 recall (56% vs 44%) at two-thirds of the cost per run and half the cost per valid finding, and on v2 (46% vs 35%) too.
- **Precision.** 100% for every agent run: no false positives and no duplicates after triage.
- **Copes with v2.** Memory let warm runs re-test known defects and correctly drop the fixed ones.

### Where it loses

- **Replays.** In v1 only 12% (cold) and 36% (warm) of agent replays reproduced, against 99% for the crawler, whose findings are single-page checks. Most agent replays broke on ERPNext form fields that have no accessible name and on records made by another role earlier in the run. Both were fixed after v1 (decision D12: attribute locators, multi-role replays), which is part of why v2 replays are higher (45% / 75%). **The v1 and v2 replay numbers therefore come from different replay code**; the v1 runs were not re-run.
- **Small samples, overlapping ranges.** Warm and cold v1 recall ranges touch (46-62 vs 38-46). With 3 runs each (2 on v2) the warm advantage is consistent but not statistically established.
- **Learning is not monotonic.** warm 3 fell back to 46% recall: memory made it confident and fast ($1.68, 3.7 min), and it finished after reaching only 56% of the journey milestones. Warm runs cover less of the journeys than cold ones overall (78% vs 93%).
- **Cost.** An agent run costs $3-4.50; the crawler is free and finds more problems in absolute numbers (about 14 valid per run: real problems that were not seeded, plus its 2 seeded finds).
- **New defects.** On v2, the agent found only 1 of the 4 new defects (one cold run); warm runs found none of them. Memory steers it toward what it has seen before.
- **Defect-specific replays.** Of the replays for seeded defects, few also pass on the clean app: a replay that follows a defect usually cannot run its steps when the defect is absent (exit 2), so it proves the defect on the bugged build but does not separate it as cleanly as a single-page check. (v2's clean-app check was stopped part-way to save time; the required metric above does not use it.)

## Design decisions

- **Own thin loop on the Vercel AI SDK** (the founders' requested stack) rather than an off-the-shelf browser agent, so the trace schema, per-step cost accounting and mid-run budget stop are first-class.
- **Every tool call states `phase` and `intent`**, so "why did the agent take step N?" is answered by the trace itself. Parallel tool calls are disabled so one step = one action = one trace line.
- **Budget stop is predictive:** before each step, the loop stops if the next step (estimated as the costliest step so far + 20%) could eat into a 5% reserve.
- **Stale page snapshots are cleared server-side** (Anthropic context editing: once the prompt passes 70k tokens, keep the 3 most recent tool results, clear at least 40k). A 30k trigger was measured to cost *more* than no clearing, because each clearing invalidates the prompt cache. Clearing only pays off on runs longer than about 30 steps.
- **Action errors are explained to the model:** Playwright's call log is parsed so "Timeout exceeded" becomes "covered by an open dialog, close it first", "element is disabled" or "ref is stale, take a fresh snapshot". These messages are generic, not app-specific; app-specific know-how is left for memory to learn.
- **Replays are structured data run by a generic runner, not model-written code.** When the agent acts, its temporary ref (`e42`) is converted into a stable locator: ARIA role, accessible name and index, read from the snapshot the agent already has (no extra browser calls). A finding's replay is (a) the recorded steps the agent picks as its first guess at a minimal path, and (b) one check from a fixed menu of *expected* behaviours (text shown or absent, no console error, no failed request, fast enough). The runner exits **0** if the expected behaviour holds, **1** if the defect is present, and **2** if the replay itself broke, so a broken script never counts as a reproduction. If the agent picks no steps, the replay falls back to every successful action since that role's last login.
  - *Why not let the model write Playwright code?* It's more expressive, but it costs tokens per finding and generated code is often subtly wrong.
  - *Why not replay the whole run?* It needs no judgment, but it includes detours, failed clicks and non-repeatable actions (records created with unique names), so it breaks far more often.
  - *What makes a replay trustworthy* is validation, not the agent's pick: it must exit 1 on the bugged snapshot and 0 on the clean one. The agent doesn't need to know what *caused* a bug, only what it did to see it. Automatically narrowing a failing replay to the minimal steps (remove a step, re-run) is planned.
  - *Limits:* elements without an accessible name can't be replayed; a replay covers one role's session, so cross-role defects replay only the last session; checks can't express visual/layout defects; replays create new records each time, so checks must not depend on document numbers.
  - Full record, including the options compared and when to revisit: [docs/decisions.md, D1](docs/decisions.md#d1-how-replay-scripts-are-built-2026-12-03).
- **The brief was verified, not assumed.** Role boundaries were read from ERPNext's permission table and confirmed by logging in as each user. Every expected total was measured in the app. That is how the default 6% sales tax was caught: an API-only check had missed it.
- **Reproducible state:** setup is a script and every run can start from a restored database snapshot, so configurations are compared under identical conditions.

## Known limits

- **Cost per step is about $0.024–0.027** on Sonnet 5.5, mostly from writing each new ~6k-token ERPNext snapshot to the cache. Shrinking snapshots is the next cost lever.
- **Milestone 1 runs stop before Submit at a $0.60 budget.** The agent reliably fills in and saves the quotation.
- **Only tested on Windows 11** with Docker Desktop.

## Repository layout

```
agent/       the agent: loop, tools, browser layer, trace, pricing, config
harness/     ERPNext setup, snapshot reset, API client (evaluation harness to come)
baselines/   crawler.ts: the scripted no-model baseline (the naive baseline is `--config naive`)
target/      brief.md (agent input) and brief.tex (printable)
docs/        decisions.md: design decisions with the options compared and trade-offs; plan.md: remaining work
test/        offline test suite (npm test) with fake local apps
infra/       frappe_docker nginx template with the socket.io Origin fix
runs/        evaluation runs (committed); runs/dev/ for test runs (ignored)
```
