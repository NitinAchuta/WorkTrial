# Plan for the remaining work

## Where we are (2026-12-03)

**Done and on `main`**
- Product brief (`target/brief.md`), verified against the live app as the real role users
- Clean ERPNext baseline + snapshot reset (`npm run setup-baseline`, `npm run reset`); snapshots `clean`, `v1`, `v2` exist; the answer key lives outside the repo
- Agent loop with structured trace, screenshots and budget/time/step stops
- Finding reports + replay scripts (`report_finding`, `npm run replay`)
- **Step 1:** naive baseline (`--config naive`), app-neutral tools, run metadata in `summary.json`
- **Step 2:** scoring harness (`npm run eval / triage / validate-replays / score`), answer key read from your Markdown table, one finish nudge for every configuration
- Decisions D1–D4 recorded in `docs/decisions.md`

**Verified on real ERPNext:** a naive smoke run went through the runner end to end (reset → run → journey count → finding → replay file), and its replay reproduced on v1. The naive baseline stops after ~5 steps and ~$0.08 even after the nudge; this is kept as the honest baseline (D4).

**Not yet seen working:** journey counting going *up* (no run has completed a journey milestone yet). The first full agent run will show it.

**Now:** naive runs done (3 x v1, in `runs/eval/`). Memory (step 5) built and tested; cold and warm runs can start. Next build step: crawler (step 6).

## Remaining steps (bare minimum, in order)

Only what the spec explicitly requires. Per-run budget **$3**, time cap **25 min**, identical for every model run. Cut for scope: AI triage suggester, memory ablation run, smarter snapshot trimming, 5xx response bodies, viewer polish.

| # | Step | Hours | Status | Required because |
|---|---|---|---|---|
| 1 | Prep: naive config, app-neutral tools, run metadata | ~1 | ✅ Done | Baselines and scoring depend on it |
| 2 | Scoring harness: runner, journey check, triage, replay validation, scorer | ~5 | ✅ Done | Every reported number |
| 3 | **Tester tools:** reload, two tabs, double submit, slow-page timing | ~1 | ✅ Done | Listed in the spec; after this the tools are final |
| 4 | Start the **3 naive runs** in the background (`eval/plan.json`) | machine time | ✅ Done | Naive uses no memory, so it can run while memory is built |
| 5 | **Memory across runs**: Markdown memory (generic vs per-app), end-of-run update checked against the trace, `--memory cold / warm / transfer`, before/after diff per run | ~6 | ✅ Done | Improvement across runs, warm vs cold |
| 6 | **Scripted crawler baseline**: links, console/network, accessibility, form fuzz; same findings format | ~4 | | Required configuration |
| 7 | **Generic login + second app (OpenProject)**; the bug chat plants ~5 bugs | ~4 | | Transfer to a second app |
| 8 | **Run viewer page, one-page QA summary, the two charts** | ~3 | | Explicitly required |
| 9 | **Docker one-command run** | ~2 | | "runs unattended from one command in a container" |
| 10 | **Evaluation runs, hand triage, README results** | ~3 hands-on + ~7 machine | | The deliverable |

About 20 h of building left. Every run must use the final agent code (same tools and prompt), which is why the naive runs start only after step 3, and cold/warm runs only after step 5.

### Run plan
| Block | Runs | Snapshot | Can start after |
|---|---|---|---|
| Naive | 3 | v1 | Step 3 |
| Cold | 3 | v1 | Step 5 |
| Warm (after 1 unscored warm-up), also the learning curve | 3+ | v1 | Step 5 |
| Crawler | 3 | v1 | Step 6 |
| v2: warm vs cold | 1–2 each | v2 | Step 5 |
| Second app: cold vs transfer | 1–2 each | OpenProject seeded | Step 7 |

About 15–18 model runs at up to $3 each (~$45–55).

## Key decisions behind the plan

| Topic | Decision | Why (short) |
|---|---|---|
| Second app | **OpenProject Community 18** on port 8081, single container. Fallback: **Odoo 18** if OpenProject is not running within ~1 h | Real roles and per-role workflows, checkable numbers, bugs plantable from admin screens without code, different domain but shared web patterns. Plane/Zammad too heavy; Twenty/Metabase gate permissions behind paid tiers; Saleor doubles scope; Odoo is another ERP |
| Memory | Markdown files, one entry per line, **generic** vs **per-app**, line caps. Updated by **one reflection call at the end of each run** whose edits must cite real successful trace steps (checked in code). Read as a cached `<memory>` block, framed as "hints, verify first" | Readable, diffable, bounded (spec). No mid-run memory tool: it costs steps and breaks the cache |
| Honest warm vs cold | Re-found *own past findings* (regression) reported separately from new ones | Shows how much of the warm gain is app knowledge vs remembered answers |
| Naive baseline | Same loop, tools, model, budget and caps; prompt exactly "test this app and report bugs" (D2) | The spec's baseline; tools made app-neutral so they leak nothing |
| Finishing early | One nudge for every configuration when >25% of budget and time remain (D4) | Same rule for all; the agent can still end early by confirming |
| Crawler baseline | Plain Playwright reusing the agent's login; per-role link discovery; console/page errors, ≥400 responses, axe, broken links, seeded-random form fuzz; same `findings.json` | Identical scoring with the agents |
| Scoring | Hand triage per run, outside the repo next to the key; deterministic scorer; ids only in committed scores (D3) | Spec requires hand triage; ground truth stays unreadable |
| Charts / viewer | Hand-written SVG; one self-contained HTML per run | No dependencies, renders on GitHub |
| Docker | Compose service on the Playwright image with the Docker socket mounted; host run stays as fallback | Reset must control the ERPNext containers |
