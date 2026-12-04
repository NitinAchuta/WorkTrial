# Evaluation and results

How the evaluation was run and scored, and every result. Back to the [README](../README.md).

## Evaluation

The shipped numbers are recomputed by `docker compose run --rm agent reproduce` (or `npx tsx harness/reproduce.ts`), which runs the scoring, chart and report steps below on the shipped runs with the keys and triage in `eval/ground-truth/`.

```bash
npm run eval -- --plan eval/plan.json            # reset + run + journey check for every planned run (resumable)
npm run validate-replays [-- --clean-check]      # replay every finding on its run's snapshot (and on clean)
npm run triage -- --key <answer-key folder>      # blank verdict files per run, written next to the key
npm run score -- --key <answer-key folder>       # metrics per run and per group -> eval/score.json
npm run charts                                   # eval/recall_vs_cost.svg and eval/learning_curve.svg
npm run report -- runs/eval                      # per run: index.html (viewer) + summary.html (one-page QA summary)
```

`index.html` shows a run's findings with evidence linked to trace steps, journey and page coverage, cost by phase and by model, what memory learned, the agent's closing summary, and every step with its intent, result, errors and screenshot. `summary.html` is the one-page summary for a QA lead: top findings, coverage, cost and what to test next.

A plan lists runs as `{ "id": "eval/cold_1", "config": "agent" | "naive", "snapshot": "v1", "args": [] }`; the name before `_<n>` is the group. The answer key folder must be outside the repo and contain the key as `bugs.json` (an array of `{ "id", "snapshots": ["v1", ...] }`) or as a Markdown table with an `ID` column and one column per snapshot (`v1`, `v2`; `x` or ✓ = active, blank or `fixed` = not); only those columns are read; the scorer refuses paths inside the repo. Scoring rules: [docs/decisions.md, D3](decisions.md#d3-how-runs-are-scored-2026-12-03).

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

![Recall vs cost per run](../eval/results/recall_vs_cost.svg)

![Learning curve](../eval/results/learning_curve.svg)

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

8 seeded defects (P01-P08). Transfer runs start with only the generic lessons from the ERPNext warm chain (2 entries: close blocking dialogs with Escape; retry rejected dates in another format), none of its ERPNext-specific notes. Cold runs start empty.

| Configuration | Recall | Precision | Replay reproduces | Cost per run | Cost per valid finding | Wall-clock |
|---|---|---|---|---|---|---|
| **Agent, transfer** | **75%** [75-75] | 94% [89-100] | **69%** [67-71] | $2.13 [2.05-2.20] | $0.29 [0.26-0.31] | 6.9 min [6.5-7.3] |
| Agent, cold | 69% [62-75] | 100% | 50% [43-57] | **$1.73** [1.67-1.79] | **$0.25** [0.24-0.26] | 6.0 min [4.9-7.0] |

Journey coverage is not counted for OpenProject (the milestone counter reads ERPNext's database); every run logged in as all three roles and finished on its own. Transfer found P07 once (transfer_1), which no cold run found; otherwise both configurations found the same five or six defects. The precision dip is one duplicate, not a false positive. With two generic lessons the carry-over is small: slightly higher recall and replay share, at a higher cost per run. No replay broke (exit 2) on OpenProject: each reproduced its defect or the defect did not show on replay.

### Where the agent wins

- **Business-logic defects.** Every agent configuration found wrong totals, status errors and permission leaks that the crawler cannot see: its 15% recall is the two seeded defects visible without understanding the app (a console error and a slow page).
- **Memory pays.** Warm beats cold on v1 recall (56% vs 44%) at two-thirds of the cost per run and half the cost per valid finding, and on v2 (46% vs 35%) too.
- **Precision.** No false positives in any agent run. The only loss is one duplicate report in an OpenProject transfer run (94% for that configuration); every other agent configuration is at 100%.
- **Copes with v2.** Memory let warm runs re-test known defects and correctly drop the fixed ones.

### Where it loses

- **Replays.** In v1 only 12% (cold) and 36% (warm) of agent replays reproduced, against 99% for the crawler, whose findings are single-page checks. Most agent replays broke on ERPNext form fields that have no accessible name and on records made by another role earlier in the run. Both were fixed after v1 (decision D12: attribute locators, multi-role replays), which is part of why v2 replays are higher (45% / 75%). **The v1 and v2 replay numbers therefore come from different replay code**; the v1 runs were not re-run.
- **Small samples, overlapping ranges.** Warm and cold v1 recall ranges touch (46-62 vs 38-46). With 3 runs each (2 on v2) the warm advantage is consistent but not statistically established.
- **Learning is not monotonic.** warm 3 fell back to 46% recall: memory made it confident and fast ($1.68, 3.7 min), and it finished after reaching only 56% of the journey milestones. Warm runs cover less of the journeys than cold ones overall (78% vs 93%).
- **Cost.** An agent run costs $3-4.50; the crawler is free and finds more problems in absolute numbers (about 14 valid per run: real problems that were not seeded, plus its 2 seeded finds).
- **New defects.** On v2, the agent found only 1 of the 4 new defects (one cold run); warm runs found none of them. Memory steers it toward what it has seen before.
- **Defect-specific replays.** Of the replays for seeded defects, few also pass on the clean app: a replay that follows a defect usually cannot run its steps when the defect is absent (exit 2), so it proves the defect on the bugged build but does not separate it as cleanly as a single-page check. (v2's clean-app check was stopped part-way to save time; the required metric above does not use it.)

