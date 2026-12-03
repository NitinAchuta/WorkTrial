# Plan for the remaining work

## Where we are (2026-12-03)

**Done and on `main`:** brief; clean baseline + snapshot reset (`clean`, `v1`, `v2`); agent loop with trace, screenshots and stops; finding reports + replays; naive baseline; scoring harness (runner, triage, replay validation, scorer); tester tools (reload, tabs, double submit, timing); memory across runs; crawler baseline; run viewer, QA summary and charts; offline test suite (26 tests); socket.io noise fixed in frappe_docker. Decisions D1-D10 in `docs/decisions.md`.

**What it took to make the agent actually test:** five rounds of probe runs (archived in `runs/eval-superseded/`) showed the agent ending runs early on its own. The fixes that worked were harness-level (D7: finish refused while journeys are unaccounted, "blocked" needs evidence, replies without tools sent back), plus effort `high`, smaller pages (D8, D9) and settling after actions (D10). Best probe: Sonnet `high` worked until its budget ran out, reaching 2/9 journey milestones on $3.

**In progress:** final check run (one cold agent run at $5 with all changes, one crawler run on real ERPNext).

**Settings:** Sonnet 5.5, effort `high`, $5 and 25 minutes per model run, for every configuration.

## Remaining steps, in order

| # | Step | Build | Machine / your time | Cost | Required because |
|---|---|---|---|---|---|
| A | **Read the check run**; fix anything it shows | ~0-1 h | - | - | Avoid wasting the full evaluation |
| B | **Make the agent app-neutral** before any evaluation: per-target config (address, accounts, roles, brief), a login that handles "Email" or "Username", per-target journey checker and reset | ~2-3 h | quick ERPNext smoke run | ~$1 | Second app; doing it first keeps every evaluation run on the same agent code |
| C | **Full ERPNext v1 evaluation** in the pinned copy: warm-up, then cold / naive / warm / crawler x 3, interleaved (13 runs) | - | ~2 h unattended | ~$35-40 | The four required configurations, >= 3 runs each |
| D | *In parallel with C:* **OpenProject target**: confirm its brief and answer key with the bug chat, snapshot/reset for its database, journey checker | ~2-3 h | - | - | Second app |
| E | **Score v1**: replay validation (+ clean check), **your hand triage**, scores, charts, per-run reports | ~0.5 h | ~1-2 h triage | - | Every reported number |
| F | **v2**: warm (memory from the v1 chain) vs cold, 2 runs each on `v2`; triage | - | ~45 min + ~30 min triage | ~$20 | "how it copes with Target A v2" |
| G | **Second app**: cold vs transfer (generic memory only), 2 runs each; triage | - | ~45 min + ~30 min triage | ~$20 | "carries over to a second app" |
| H | **Docker one-command run** (Playwright image, Docker socket for the reset; host run as fallback) | ~2 h | - | - | "runs unattended from one command in a container" |
| I | **Write-up**: README results (mean and range per configuration, both charts, where the agent loses), final memory snapshot, cleanup of plan and decisions | ~1-2 h | - | - | Deliverable |

**Totals:** ~8-11 h of building, ~4 h of unattended runs, ~3 h of your triage, ~$75-80 in model costs.

**Order of dependencies:** A -> B -> C (with D in parallel) -> E -> F and G -> I. H can happen any time after B.

## Open questions
- Does the bug chat already have an **OpenProject brief and answer key** (same Markdown table format), or does it still need to write them?
- Is there a **deadline**? If time gets short, cut in this order: Docker (document the host run instead), v2 down to 1 run each, second app down to 1 run each. Never cut the four v1 configurations, hand triage, or the charts.

## Key decisions behind the plan
See `docs/decisions.md` (D1-D10) for the options compared and trade-offs. Second app: OpenProject Community 18 on port 8081 (single container, real roles, admin-plantable bugs); fallback Odoo 18.
