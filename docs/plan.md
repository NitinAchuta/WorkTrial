# Plan for the remaining work

Status on 2026-12-03: brief, clean baseline + reset, agent loop with tracing and budget stops, finding reports and replay scripts are done (see README). This plan covers everything else the spec requires, in dependency order. Estimates are build hours with Claude, excluding review; machine time for evaluation runs is listed separately.

## Key decisions taken for the plan

| Topic | Decision | Why (short) |
|---|---|---|
| Second app | **OpenProject Community 18** on port 8081, single container. Fallback: **Odoo 18** if OpenProject is not running within ~1 h | Real roles and per-role workflows, checkable numbers (time, cost, budgets, % complete), bugs plantable from admin screens without code, explicit accessibility focus, different domain but shared web patterns. Plane/Zammad are too heavy next to ERPNext; Twenty/Metabase gate permissions behind paid tiers; Saleor doubles scope; Odoo is another ERP (weaker transfer test) |
| Memory | Markdown files, one entry per line, **generic** vs **per-app**, hard line caps. Written by **one reflection call at the end of each run** whose edits must cite real successful trace steps (checked in code). Read as a cached `<memory>` block in the system prompt, framed as "hints, verify first" | Readable, diffable, bounded (spec). No mid-run memory tool: it costs steps and breaks the cache. Evidence checks stop invented facts |
| Honest warm vs cold | Report re-found *own past findings* (regression) separately from new ones; one ablation run with the re-check list emptied | Shows how much of the warm gain is app knowledge vs remembered answers |
| Naive baseline | Same loop, tools (incl. `report_finding`), model, budget and caps; prompt exactly "test this app and report bugs"; no brief, no memory | Needs a way to report to be scored, and the spec says "same browser tool". Tool descriptions are made app-neutral first so the tools leak no knowledge |
| Crawler baseline | Plain Playwright reusing the agent's login, breadth-first link discovery per role, checks: console/page errors, ≥400 responses, axe (serious/critical), broken links, seeded-random form fuzz. Emits the same `findings.json` with replays | Same login and output format as the agent → identical scoring. Crawlee adds weight without solving per-role login |
| Scoring | Hand triage file per run, **outside the repo** next to the answer key; optional cheap-model suggestions that must be confirmed; deterministic scorer | Spec requires hand triage; keeps the key and verdicts unreadable by the agent or its memory |
| Replay validation | Batch: reset to bugged snapshot → run all replays → reset to clean → run all again; reset every ~15 replays | Each reset costs ~45 s; replays create data that can affect later ones |
| Charts / viewer | Hand-written SVG; one self-contained HTML per run | No dependencies, renders on GitHub |
| Docker | Compose service on the Playwright image with the Docker socket mounted, `reset.ts` uses `docker exec`; host run stays as fallback | Reset must control the ERPNext containers from inside the agent container |

Each decision gets a full entry (options, trade-offs, revisit-if) in `docs/decisions.md` when it is implemented.

## Bare-minimum scope (agreed 2026-12-03)
Only what the spec explicitly requires. Cut: AI triage suggester, memory ablation run, smarter snapshot trimming, 5xx response bodies, viewer polish. Per-run budget **$3**, time cap **25 min**, identical for every model run.

| # | Step | Hours | Required because |
|---|---|---|---|
| 1 | Prep: app-neutral tool descriptions, `--config naive`, run metadata (config, snapshot, git SHA, model, caps) in `summary.json` | ~1 | Baselines and scoring depend on it |
| 2 | Scoring harness: orchestrator (reset before each run, resumable), journey check via API, scorer from hand triage (outside the repo), batch replay validation | ~5 | Every reported number |
| 3 | Memory across runs (cold/naive runs can start in the background during this step) | ~6 | Improvement across runs, warm vs cold |
| 4 | Tester behaviours listed in the spec: reload, two tabs, double submit, slow-page timing | ~1 | Listed in the spec |
| 5 | Scripted crawler baseline (links, console/network, axe, form fuzz) | ~4 | Required configuration |
| 6 | Generic login + OpenProject second app (bug chat plants ~5 bugs) | ~4 | Transfer to a second app |
| 7 | Run viewer page, one-page QA summary, the two charts | ~3 | Explicitly required |
| 8 | Docker one-command run | ~2 | "runs unattended from one command in a container" |
| 9 | Evaluation runs, hand triage, README results | ~3 hands-on + ~7 machine | The deliverable |

Total ~26 h of building. Measurement (step 2) comes before memory so the learning curve can be measured and baseline runs can start early.

### Run plan
| Block | Runs | Snapshot |
|---|---|---|
| Cold | 3 | v1 |
| Warm (after 1 unscored warm-up), also the learning curve | 3+ | v1 |
| Naive | 3 | v1 |
| Crawler | 3 | v1 |
| v2: warm vs cold | 1-2 each | v2 |
| Second app: cold vs transfer | 1-2 each | OpenProject seeded |

About 15-18 model runs at up to $3 each (~$45-55).

## Settled with the user
- Budget $3 / 25 min per run. Snapshots `v1` and `v2` exist; the answer key lives outside the repo. The bug chat plants the OpenProject bugs the same way.
