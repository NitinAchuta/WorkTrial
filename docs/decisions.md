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

## D5. Memory across runs (2026-12-03)

### Problem
The spec wants an agent that "gets measurably better across runs and carries what generalises to a new app, keeping what it retains readable, diffable and bounded", plus a snapshot of what it retained after each run, and the ability to answer "what did the agent know at the start of this run that it didn't know at the start of the last one?". Warm vs cold must be an honest comparison, and memory must not mislead the agent when v2 moves the UI.

### Options considered
| | Option | For | Against |
|---|---|---|---|
| A | A `remember` tool the agent calls mid-run | Captures things in the moment | Spends steps, changes the prompt mid-run (breaks caching), hard to bound |
| B | **One reflection call at the end of each run**, edits checked in code | One cheap call; memory is fixed during a run so it caches; edits can be validated against the trace | Reflection only sees the trace digest, not raw pages |
| C | Store raw past traces and retrieve from them | Nothing lost | Not readable or bounded; retrieval adds steps and cost |

### Decision
**B.** Memory is Markdown, one entry per line with bookkeeping at the end (`{src verified hits stale}`), in three files: `memory/generic.md` (heuristics for any web app), `memory/apps/<target>/notes.md` (this app) and `memory/apps/<target>/recheck.md` (the agent's own past findings). Caps: 40 / 50 / 20 lines and ~12k characters in the prompt; eviction removes the least-confirmed, oldest entries first.
- **Reading:** `--memory warm` adds a `<memory>` block to the system prompt, framed as "notes from earlier runs, may be out of date: verify before relying on them, never report from memory alone". `--memory cold` (the default) reads and writes nothing; the naive baseline never uses memory.
- **Writing:** after a warm run, one model call proposes up to 10 edits (`add / verify / contradict / edit / delete`). Code rejects edits that cite no real step of this run, adds/verifies/edits whose cited steps all failed, unknown ids, and any model attempt to add re-check entries. Re-check entries are created or confirmed by code from the run's findings (or the finding's `recheck_id`).
- **Staleness (v2):** a contradicted entry is marked stale; contradicted in a second run, or not re-verified in the next run, it is removed.
- **Snapshots:** each warm run writes `memory_before/`, `memory_after/` and `memory_diff.md` and a memory block in `summary.json`; the reflection call is logged as its own trace step with tokens and cost.

### Trade-offs accepted
- Recall gained by re-finding remembered defects (re-check list) is legitimate regression testing but not new discovery; findings carry `recheck_id` so the two can be reported separately.
- Validation proves an edit is *grounded in a real step*, not that its wording is correct; a wrong but cited note can survive until contradicted.
- The reflection model also sees harness behaviour (e.g. the finish nudge) and may write it down as a heuristic; that is visible in the diff and is the same for every warm run.

### Verified
Offline: bad edits rejected with the right reason, stale entry expired a run later, re-reported defect confirmed instead of duplicated, caps held. One real reflection on a naive trace: $0.005, 4 s, three sensible edits accepted.

### Revisit if
Warm runs get *worse* on v2 (stale notes misleading them) → shorten expiry; memory fills with near-duplicates → add a merge rule.

## D6. Telling the agent its budget is meant to be used (2026-12-03)

### Problem
In the first cold/warm runs our agent ended every run voluntarily after 8-19 steps and $0.14-0.43 of $3, saying page snapshots were "very large" and it stopped "because of cost". It treated cost as its own problem; the snapshot tool's description even said old snapshots were cleared "to save cost". Those runs are archived in `runs/eval-superseded/agent-quit-early/`.

### Decision
- **Our agent's instructions** state its budget and time, that they are meant to be used for testing, that page size and cost are managed for it, and that it should keep going until the journeys are covered or the run is stopped.
- **All configurations:** the "to save cost" wording is removed from the snapshot tool, and `type` waits 0.6 s after typing so autocomplete lists finish rendering before the snapshot (their refs had gone stale).

### Trade-offs accepted
- The naive baseline does not get the budget paragraph: it is part of our agent's testing approach, like the brief. The finish nudge (D4) remains the only budget-related message both configurations share.
- The 0.6 s wait adds a little wall-clock time to every typing step for every configuration.

### Revisit if
The agent now overspends on low-value actions (e.g. re-reading the same page) instead of covering journeys: add guidance on prioritising journeys rather than removing the budget paragraph.

### D6 revised (2026-12-03): no budget or money wording at all
The second batch (`runs/eval-superseded/stopped-early-2/`) still stopped early: cold at ~$1 of $3 citing page size, warm after re-checking one remembered defect. Mentioning the budget may itself keep cost on the model's mind, so **all budget and money wording was removed** from what the model sees: the budget paragraph in our agent's instructions is reduced to "Keep testing until you have covered the key journeys as each role and tried what real users do, or until the run is stopped for you", and the finish nudge no longer quotes dollars or minutes. A test guards that the nudge never mentions money. The "to save cost" removal and the 0.6 s autocomplete wait stay.

## D7. Finishing is refused while journeys remain unattempted (2026-12-03)

### Problem
Five test runs across three prompt wordings (budget paragraph, no budget wording, "find all the bugs, journeys as a guide") all ended voluntarily after 5-35 steps with 0 of 9 journey milestones, while the agent's own summary said it had not done the journeys. Prompt wording shifts how far it gets but has never stopped it quitting.

### Options considered
| | Option | For | Against |
|---|---|---|---|
| A | More prompt wording | Simple | Tried three times; the agent agrees and stops anyway |
| B | **Coverage rule in `finish`** | Enforced, not requested; the agent states what it covered, which is useful in the trace | Relies on the agent's own report of which journeys it attempted |
| C | Remove `finish` entirely (run to budget) | Guaranteed spend | An agent that really is done can't stop; penalises cost-effectiveness |

### Decision
**B.** `finish` takes `journeys_completed` and `journeys_not_attempted`. While any journey is unattempted and more than 25% of both budget and time remain, `finish` is refused **every time** ("Not finished: J2, J3 not attempted yet. Continue with J2."), logged as `finish_refused`. With low budget or time it is always accepted, so it cannot get stuck. The D4 single nudge still applies after that.

### Trade-offs accepted
- The rule depends on the agent's honest self-report. So far it has been candid ("I did not run J1-J3"); if it starts claiming coverage it did not do, the journey checker in the harness (API-based) will show the discrepancy.
- The naive baseline gets the same tool, but with no brief it has no journey list, so in practice only the D4 nudge applies to it.

## D8. Compact page snapshots (2026-12-03)

### Problem
The agent repeatedly gave "page snapshots were very large" as its reason to stop. ERPNext's new-quotation page was 19,329 characters, which also exceeded the 15,000-character cap, so the bottom of the form (totals, taxes) was cut off.

### Decision
Before a snapshot is shown to the model, **bare wrapper lines** (a `generic` with no name, text, state or click cursor: pure nesting) are dropped and their children re-indented. Every line with text, a name, a state or a click cursor keeps its ref. The full snapshot is still used to build stable locators for replays.

### Result
New quotation 19,329 → 11,782 characters (61%), customer list 6,083 → 3,945 (65%), with 0 meaningful lines lost (checked line by line). The quotation form now fits under the cap, so totals are visible.

### Trade-offs accepted
A bare wrapper's ref can no longer be clicked by the agent; such elements have nothing to click or read by definition.

### D7 revised (2026-12-03): the harness, not the agent, decides when the run is over
The first version of the coverage rule was bypassed in both test runs (`probe_cold_3`, `probe_warm_3`): the cold agent called `finish` with the "not attempted" list empty while its summary said it had not tested J1-J3, and the warm agent, refused twice, replied with plain text, which ends a Vercel AI SDK loop. Research on premature completion points the same way: the completion judgment should be made by the harness, and the model's stated reason for stopping is often not the real one (see the sources in the plan discussion: Anthropic's harness-design write-ups, Claude Code Stop hooks, the "premature completion" pattern).

Changes:
- **Journeys come from the brief.** The harness reads the journey ids (J1, J2, J3) from `target/brief.md`. `finish` takes a status per journey: `completed`, or `blocked` with a reason. Any journey not accounted for counts as not attempted, so an empty list is refused.
- **Stop-hook continuation.** If the model replies without a tool call before `finish` is accepted, the harness appends "You replied without using a tool, but the run is not over…" and continues the conversation, at most 3 times per run, for every configuration. Each continuation is a `harness_continue` trace line. Sonnet 5.5 rejects forced tool choice, so the SDK's `toolChoice: 'required'` pattern is not available.
- **Commitment up front.** A `test_plan` tool records the agent's plan; our agent's instructions ask it to start with one, and a refused `finish` repeats the plan back to it.

Trade-off: the journey status is still self-reported; the harness's API-based journey check (`journeys.json`) shows whether the claims hold.

### D7 revised again (2026-12-03): "blocked" must be shown, not claimed
In `probe_cold_4` / `probe_warm_4` both agents marked every journey `blocked` and finished at ~$0.45 of $3, one explaining that page snapshots "used up my budget". A blocked journey now needs an `evidence_step`: a step of this run with an action error, a console/network error, or a result showing the app refused or lacked something. Reasons about budget, time, context or page size are rejected, since the harness owns those. The trace now records every journey's claimed status, reason and evidence step.

## D9. Send only what changed on the page; Sonnet at effort high, $5 per run (2026-12-03)

### Problem
In the best probe run (`probe5_sonnet_high`: 59 steps, $2.62, stopped by budget at 2/9 milestones) 95% of each step's cost was input: ~50k tokens read per step against ~230 written, because every action returned the whole page again even when typing one field changed two lines. The budget, not the agent's willingness, had become the limit.

### Decision
- **Diffs:** when the agent stays on the same page (same role, tab and URL), an action returns only the lines added and removed since the previous snapshot. A full page is sent after navigation, when more than ~40% of lines changed, on the explicit `snapshot` tool, and after two diffs in a row, so that a complete copy is always among the 4 most recent tool results kept by context clearing (raised from 3). Refs stay valid within a page, so earlier refs remain usable.
- **Model settings:** Sonnet 5.5 at effort `high` for every configuration (Opus 5.5 did about as well per dollar at twice the token price; Sonnet at `high` never tried to stop early and used two roles). **$5 per run** for every model-driven configuration, up from $3, because $3 ran out partway through J1.

### Result (measured on the real quotation form)
Typing a customer: 20,312-character page → 1,106 characters received; picking it: 3,181; over a short sequence roughly half the reading.

### Trade-offs accepted
- The agent must combine a diff with the last full page it saw. If it loses track, the `snapshot` tool gives the full page.
- Higher effort and budget raise the cost of the evaluation (~$75–100 instead of ~$50).

## D10. Scripted crawler baseline, and settling after actions (2026-12-03)

### Crawler
The spec's no-model baseline: `baselines/crawler.ts` (or `"config": "crawler"` in an eval plan). It logs in through the agent's own login code as each role, crawls same-site links breadth-first (logout and download links skipped), and on every page checks console/page errors, failed requests, the page's own HTTP status (broken links), load time (> 3 s), and accessibility with axe-core (WCAG 2 A/AA, serious and critical only). On up to 8 pages per role it fills every text field with one seeded-random hostile value (empty, 5,000 characters, -1, 1e309, unicode, a script tag, SQL-like quotes, a huge number), submits, and reports server errors and script crashes. Problems are grouped (one finding per axe rule, per console message, per failed endpoint, listing every page) and capped at 30; each finding gets a replay (`no_console_error`, `no_failed_request`, `max_duration_ms`, or the new `no_axe_violation`). Output is the same `findings.json` / `trace.jsonl` / `summary.json` as the agents, with cost $0.

Trade-offs: it only finds pages reachable by links (ERPNext's search bar and buttons are invisible to it), and it cannot judge business logic, so wrong totals or permission leaks shown as normal pages are out of its reach. That gap is what the comparison is meant to show. Chrome's "Failed to load resource" console messages are not reported separately, since they duplicate failed requests.

### Settling after actions (affects every configuration)
`settle()` used Playwright's "networkidle" load state, which is reached once per page load, so after a click it returned immediately: snapshots could be taken before a save had responded (the agent often took an extra snapshot "to check whether it saved"), and the crawler attributed a save's server error to the next page. It now counts requests in flight per page and waits until none has been open for 0.5 s (up to 5 s), ignoring long-lived live-update connections (socket.io, event streams). On real ERPNext actions settle in 0.6-1.3 s.

## D11. Typed API URLs are allowed (2026-12-03)

**What happened.** In the v1 evaluation the agent sometimes typed the app's REST API into the address bar: 11 navigations in 4 of 7 agent runs. Two kinds: reading database tables as JSON (cold_1 only: stock bins, stock ledger, stock entries, order status; its finding F-006 relies on this), and calling server actions by URL (`make_delivery_note`, `make_sales_invoice`; warmup_0, cold_1, cold_2, cold_3). No warm run after the warm-up did it, and memory never recorded it as a tip. Naive and crawler runs never did it.

**Options.** (a) Allow it: it is still the browser, with the role's own session. (b) Block `/api/...` in typed URLs (navigate, new_tab).

**Decision: (a), allow.** A user who knows or guesses an API URL can type it with their own login, and if the server lets them read or do something their role forbids, that is a real defect (broken access control), however unlikely a user is to try. The black-box rule ("the browser, never the database") still holds: the agent has no database or admin access, only what its role's session can reach.

**Trade-off.** Findings reached only through an API URL have reproduction steps an ordinary user would not take, and calling server actions directly skips checks the screens make. The write-up notes which findings came that way (cold_1 F-006). A block was implemented and reverted the same day; typed URLs are still confined to the app's own address (`checkUserUrl` in `agent/tools.ts`).

## D12. Replays that find unnamed fields, and that can't pass for the wrong reason (2026-12-03)

**What the v1 validation showed.** Of 48 agent replays, 35 broke (exit 2) with click/fill timeouts at steps 2-4, and 3 reported the defect even on the clean app.

**Cause 1: unnamed fields were dropped from replays.** Replays found elements by ARIA role + accessible name. ERPNext's form fields have no accessible name (the label is not linked to the input): on a new Quotation, 110 of 140 interactive elements. Those actions were left out of the replay (157 of 549 successful clicks and fills in the v1 runs), so e.g. the customer was never filled in and the next button never appeared.
*Fix:* when an element has no name, the locator falls back to a stable attribute selector read from the live element, as Playwright's codegen does: test ids, `id`, `name`, `data-*`, `aria-label`, `placeholder` or `title` on the element or its nearest ancestor (generated-looking values skipped), or its exact text, plus its position among visible matches. On live ERPNext, 425 of 433 interactive elements on the Customer, Quotation and Sales Order forms now get a locator, and every one finds the same element again (checked by element identity); the 8 left are unlabeled grid checkboxes and icons.

**Cause 2: a check could fail for the wrong reason.** The 3 loose replays were one step: open the record by its URL. After a reset the record doesn't exist, ERPNext shows "could not find what you were looking for" (HTTP 200), and the check "Partially Ordered is shown" fails, which read as "defect present".
*Fix:* each replay records the page title when the finding was reported; a replay that ends on a differently titled page exits 2 ("did not reach the defect"), not 1. The `replay_steps` description now says the replay starts from a reset app, so it must include the steps that create the records it needs.

**Still a limit.** A replay runs as one role. A defect that needs records made by other roles first (e.g. an invoice from Accounts after Sales and Stock steps) can't be rebuilt by it, and is now honestly reported as broken (exit 2) rather than passing or failing by accident. Multi-role replays would fix this.

**Effect on results.** Replays are recorded when the agent runs, so the v1 replays keep their v1 locators; these fixes apply to runs made with this code.

### D12 revision: multi-role replays (2026-12-03)
v2 validation still broke 16 of 21 replays. 6 of the 7 that failed at step 2 were cross-role: a Stock finding whose replay opened the sales order the Sales user had created earlier in the run, which doesn't exist after a reset. 4 more failed the title guard only because titles carry generated names (`new-sales-invoice-pwrzchqefu`, `ACC-SINV-2026-00003`).

- Each replay now also has `full_steps`: every successful action of every role from the start of the run up to the finding, with `login` / `switch_role` steps where the run changed role, ending on the finding's role. The validator tries the agent's short replay first; if it breaks, it resets the app and runs the full history (record names line up only on a freshly reset app), then resets again. A developer runs it with `npm run replay -- <spec> --full` after a reset.
- The trace now stores each action's replayable form, and `harness/rebuild-replays.ts` adds `full_steps` to replays recorded before this change, from their traces (no model calls). v2 and OpenProject runs have full locators in their traces; v1 traces lack locators for unnamed fields, so v1 replays are not rebuilt.
- The title guard ignores notification counts, generated names of unsaved records, and any token with digits.

Trade-off: a full replay is long (up to ~150 actions, 2-4 minutes) and includes the agent's successful detours, so it is a faithful but not minimal reproduction. The short replay stays first, and the steps in each finding remain the human-readable version.
