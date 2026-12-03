# Design decisions

Each entry records the problem, the options considered, what was chosen, and the trade-offs accepted.

## D1. How replay scripts are built (2026-12-03)

### Problem
The spec requires every finding to have "a replay script that exits non-zero while the defect is present". The agent clicks elements by refs such as `e42`, which are regenerated on every page snapshot, so a script that says "click e42" stops working the moment it is run again. A replay needs (1) steps that still find the right elements later and (2) a check that decides whether the defect is present.

### Options considered

| | Option | How it works | For | Against |
|---|---|---|---|---|
| A | **Structured replay** | The agent picks which of its recorded steps reproduce the defect, plus one check from a fixed menu. A generic runner executes it | Cheap (a few extra tool fields, no code generation). Deterministic, readable, diffable. Short replays break less | The check menu is limited; the agent's pick can be wrong |
| B | **Model-written code** | The model writes a free-form Playwright script per finding | Can express any check | Extra tokens per finding; generated code is often subtly wrong and hard to trust; still needs validation |
| C | **Replay everything** | Replay every action from login up to the report | No judgment needed; feels like a "true recreation" | Still needs a check from somewhere. Replays detours and failed clicks, repeats actions that can't happen twice (records created with unique names), and includes unrelated work, so it breaks far more often |

### Decision
**A by default, C (narrowed) as the fallback.**

- When acting, the agent's temporary ref is converted into a **stable locator**: ARIA role + accessible name + index among identical matches, read from the snapshot the agent already has. Asking Playwright to describe an element directly was tried and rejected: it invalidated all existing refs mid-run.
- `report_finding` takes `replay_steps` (the agent's first guess at the minimal path) and a `check` that states the **correct** behaviour: `text_visible`, `text_absent`, `no_console_error`, `no_failed_request` or `max_duration_ms`.
- The fallback is every **successful** action since that role's last login: option C limited to one session, without failed actions or plain re-reads.
- The runner (`npm run replay -- <file>`) exits **0** if the expected behaviour holds, **1** if the defect is present, **2** if the replay itself broke. Without code 2, a broken script would also exit non-zero and be counted as a reproduction.

### Why
- **The agent doesn't need to know what caused a defect.** It is black-box; finding the cause is the developer's job. It only needs to say what it did to see the defect, which is a question about its own recorded actions.
- **Trust comes from validation, not from the pick.** A replay counts as reproducing only if it exits 1 on the bugged snapshot **and** 0 on the clean one. A wrong pick fails validation; it cannot fake a reproduction. The fallback then supplies the setup steps a pick may have left out.
- **Option C is not safer in practice**: the extra steps are extra places to break (exit 2), so fewer findings would end up with a working replay, and it would still need A's check.

### Trade-offs accepted
- **Expressiveness:** visual and layout defects can't be expressed with the check menu. Their findings carry screenshots but no meaningful replay.
- **Elements without an accessible name** (e.g. unlabeled grid cells) get no stable locator, so those steps are left out and reported to the agent as unreplayable.
- **One role per replay:** cross-role defects (e.g. Sales creates, Accounts sees the wrong total) replay only the last role's session.
- **Replays create real data** each time, so checks must not depend on document numbers. The tool description says so; the agent can still get it wrong.
- **Text checks look at the whole page**, so `text_visible "392.57"` passes if that number appears anywhere, not only in the total.

### Verified
Against a fake local app: defect present → exit 1, defect fixed → exit 0, renamed button → exit 2, fallback → exit 1. A failed detour click was excluded from both replay and fallback.

### Revisit if
- Validation shows a low replay-reproduce rate because of missing setup steps → add automatic narrowing (start from the full session, drop one step at a time, keep the shortest set that still exits 1).
- Many findings are layout/visual → consider an on-demand screenshot-comparison check.
- Cross-role defects are common → allow multi-session replays.

## D2. What the naive baseline gets (2026-12-03)

### Problem
The spec's naive baseline uses "the same main model, browser tool and budget, with one prompt ('test this app and report bugs') and nothing retained". Our tools and instructions were written alongside the ERPNext agent, so some of them carried app knowledge or testing strategy that would quietly help (or handicap) the baseline.

### Options considered
| | Option | For | Against |
|---|---|---|---|
| A | Naive gets **no** `report_finding`, reports in free text | Purest reading of "one prompt" | Can't be scored on replays or evidence at all; its replay share would be 0 for reasons unrelated to testing ability |
| B | Naive gets the **same tools**, made app-neutral; no system prompt, no brief, no memory | Same browser tool as the spec says; differences in results come from the brief, instructions and memory, which is what the comparison should show | `report_finding`'s description still teaches *how* to write a finding (fields, replay check) |
| C | Naive gets our full system prompt minus the brief | Isolates the brief's value | Not the baseline the spec describes |

### Decision
**B.** `--config naive` runs the same loop, tools, model, budget, time and step caps, with no system prompt and the prompt exactly "test this app and report bugs".

Before this, tool descriptions were made app-neutral: the ERPNext link-field hint, the `/desk/quotation/new` path example and the `392.57` check example were removed, and the mechanics of refs and cleared snapshots moved from our agent's prompt into the tool descriptions so both configurations receive them identically.

### Trade-offs accepted
- `report_finding` gives the naive agent a reporting structure it would not invent from one prompt. This makes it a slightly *stronger* baseline, which is the honest direction to err in.
- The login tool's role names (`sales`, `stock`, `accounts`) hint at the domain; unavoidable, since the baseline needs to log in with the same accounts.

### Revisit if
The naive baseline turns out stronger than our cold agent on some metric: report it as found, and check whether a shared tool description is doing the work.

## D3. How runs are scored (2026-12-03)

### Problem
The spec asks for recall, precision, replay share, journey coverage, cost per run, cost per valid finding and wall-clock time per configuration (mean and range over ≥3 runs), with every finding triaged by hand, while the ground truth must never be readable by the agent.

### Decision
- **Hand triage is the source of truth.** `npm run triage -- --key <folder>` writes one file per run *in the answer-key folder* with a blank verdict per finding: `seeded:<bug id>`, `valid-unseeded`, `false-positive` or `duplicate-of:<F-id>`. The scorer refuses key/triage paths inside the repo, and the committed `eval/score.json` contains bug ids only, never descriptions.
- **Recall** = distinct seeded bugs found ÷ bugs active in the run's snapshot (the key's `snapshots` list per bug). A second finding of the same seeded bug counts as a duplicate, not as extra recall.
- **Precision** = (unique seeded + valid-unseeded) ÷ all findings; duplicates and false positives count against it.
- **Replay share** = findings whose replay exits 1 on the run's snapshot ÷ all findings (only reported once every finding has been replayed). **Defect-specific share** (seeded findings whose replay also exits 0 on clean) is reported separately with `--clean-check`.
- **Journey coverage** = share of J1–J3 milestones reached, counted through the API as new documents by each role user before vs after the run, so documents already in a snapshot are never credited.
- **Groups** come from run names (`eval/cold_1..3` → "cold"), so a plan can define any comparison without code changes.

### Trade-offs accepted
- Hand triage is slow (~2 h for the full evaluation) but is what the spec asks for and avoids a model grading itself. A model-suggested triage was cut for scope.
- Replay share counts a replay of a false positive that "reproduces" the reported behaviour; that is why defect-specific share is reported alongside it for seeded bugs.
- Journey coverage is an ERPNext-specific checker in the harness (the agent stays app-neutral); the second app needs its own.

### Revisit if
Triage verdicts turn out inconsistent between runs → add a short written rubric for each verdict before final triage.

## D4. Finishing early: one nudge for every configuration (2026-12-03)

### Problem
The first naive-baseline smoke run reported one finding and called `finish` after 5 steps, 23 seconds and $0.06 of its $3 budget. With only "test this app and report bugs", the model treated one reported bug as the task being done. Left alone, the baseline looks like a strawman; forcing every run to spend its whole budget would hide whether an agent can stop when it is genuinely done.

### Options considered
| | Option | For | Against |
|---|---|---|---|
| A | Leave it: agents finish whenever they choose | Literal spec baseline | The naive baseline quits after one bug; comparison is easy to dismiss as unfair |
| B | Remove `finish`: every run continues until budget or time runs out | Equal spend across configurations | Penalises stopping when done, which matters for cost-effectiveness |
| C | **One nudge for every configuration**: the first `finish` with more than 25% of both budget and time left is answered with "you still have $X and N minutes left; continue testing, or call finish again to confirm" | Same rule for all configurations, adds no knowledge about the app, and the agent can still end early by confirming | Slightly changes the "one prompt" baseline: it receives one generic reminder |

### Decision
**C.** The run now stops when `finish` is *accepted*, not when it is called. A nudged finish is logged with outcome `finish_nudged`.

### Trade-offs accepted
- The naive baseline gets one extra, generic message beyond its single prompt. It carries no testing strategy and no app knowledge, and our agent gets exactly the same message under the same rule.
- The 25% threshold is a judgment call: low enough not to fire when an agent finishes near the end, high enough to catch quitting almost immediately.

### Revisit if
Agents routinely confirm `finish` right after the nudge (the nudge then changes nothing and can go), or if they start ignoring real completion to keep spending (raise the threshold or drop the nudge).
