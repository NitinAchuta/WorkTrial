# Architecture

How the agent, the harness and the bundled apps fit together. Back to the [README](../README.md).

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
  - *Limits (as first built):* elements without an accessible name couldn't be replayed, and a replay covered one role's session only. Both were fixed after the v1 evaluation (D12: attribute locators for unnamed fields, multi-role `full_steps` replayed on a freshly reset app). Still true: checks can't express visual/layout defects, and checks must not depend on document numbers.
  - Full record, including the options compared and when to revisit: [docs/decisions.md, D1](decisions.md#d1-how-replay-scripts-are-built-2026-12-03).
- **The brief was verified, not assumed.** Role boundaries were read from ERPNext's permission table and confirmed by logging in as each user. Every expected total was measured in the app. That is how the default 6% sales tax was caught: an API-only check had missed it.
- **Reproducible state:** setup is a script and every run can start from a restored database snapshot, so configurations are compared under identical conditions.

## Output

Each run writes `runs/<run_id>/`:

- `trace.jsonl`: one line per step with the fields the trial requires (`run_id, step, ts, phase, intent, action, observation, model_call, budget_remaining_usd, outcome, finding_ids`), plus `observation.result` (exactly what the tool told the model, minus the page snapshot) and `model_call.cache_write_tokens`.
- `shots/NNN.png`: a screenshot after every step.
- `summary.json`: spend, steps, stop reason and the agent's final summary. It is written without a model call, so it exists even when the budget runs out.

## Repository layout

```
agent/       the agent: loop, tools, browser layer, trace, pricing, config
harness/     ERPNext setup, snapshot reset, API client (evaluation harness to come)
baselines/   crawler.ts: the scripted no-model baseline (the naive baseline is `--config naive`)
target/      brief.md (agent input) and brief.tex (printable)
docs/        decisions.md: design decisions with the options compared and trade-offs; architecture, development and evaluation guides
test/        offline test suite (npm test) with fake local apps
infra/       frappe_docker nginx template with the socket.io Origin fix
runs/        evaluation runs (committed); runs/dev/ for test runs (ignored)
```

