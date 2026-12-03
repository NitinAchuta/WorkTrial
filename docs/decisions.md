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
