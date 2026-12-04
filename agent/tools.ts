import { tool } from "ai";
import { z } from "zod";
import { ACCOUNTS, BASE_URL, ROLES, type Role } from "./config.js";
import type { Locator } from "playwright";
import type { BrowserSessions, Observation, StableLocator } from "./browser.js";
import { CATEGORIES, SEVERITIES, type FindingStore } from "./findings.js";
import type { ReplayAction, ReplaySpec } from "./replay.js";

export const PHASES = ["explore", "journey", "review", "report"] as const;

// Every tool call must say which phase it belongs to and why it is being made.
// That is what lets a reviewer answer "why did the agent take step N?" from the trace.
const base = {
  phase: z.enum(PHASES).describe("Which phase of testing this action belongs to."),
  intent: z.string().describe("One sentence: what you are checking or trying to achieve with this action."),
};
const role = z.enum(ROLES);

export type StepRecord = {
  phase: string;
  intent: string;
  action: { type: string; target: string | null; value: string | null; locator?: StableLocator | null; replay?: ReplayAction | null };
  observation: Observation;
  outcome: string;
  result: string;
  finding_ids: string[];
};

// Every browser action of the run, kept so a finding can be turned into a replay.
// action is null when the step can't be replayed (its element had no stable name).
export type RecordedAction = { step: number; role: Role | null; ok: boolean; login: boolean; action: ReplayAction | null };

const HISTORY_LENGTH = 10;

// Collects what happened during the current model step so run.ts can join it with token usage.
export class StepRecorder {
  step = 0;
  stepStartedAt = 0;
  // When the model finished deciding (first tool started), so latency excludes browser time.
  modelDoneAt: number | null = null;
  current: StepRecord | null = null;
  // Recent steps' observations, so a finding's evidence can be attached without the model retyping it.
  history: { step: number; observation: Observation }[] = [];
  actions: RecordedAction[] = [];
  // Outcome and result text of every step, so finish can check a "blocked" journey's evidence.
  outcomes = new Map<number, { outcome: string; result: string; errors: string[] }>();
  take() {
    const r = this.current;
    this.current = null;
    return r;
  }
  remember(observation: Observation) {
    this.history.push({ step: this.step, observation });
    if (this.history.length > HISTORY_LENGTH) this.history.shift();
  }
}

// Playwright explains *why* an action failed deep in its call log; the first line only says
// "Timeout exceeded". Turn the cause into advice the model can act on, on any app.
export function explainActionError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e).replace(/\x1b\[[0-9;]*m/g, "");
  const first = msg.split("\n")[0];
  const blocker = msg.match(/-\s+(<.*?>.*?)\s+intercepts pointer events/);
  if (blocker)
    return `ERROR: ${first} The target is covered by another element: ${blocker[1].slice(0, 200)}. An open dialog, popup or overlay is probably in the way. Close it first (its close button or Escape), then retry.`;
  if (msg.includes("element is not visible"))
    return `ERROR: ${first} The element exists but is not visible. It may be inside a collapsed section, another tab, or a menu that must be opened first.`;
  if (msg.includes("element is not enabled"))
    return `ERROR: ${first} The element is disabled. Something else probably has to be filled in or done first.`;
  if (/aria-ref=/.test(msg) && !msg.includes("resolved to"))
    return `ERROR: ${first} That ref no longer exists; the page changed since your snapshot. Take a fresh snapshot and use the new ref.`;
  return `ERROR: ${first}`;
}

// An action that takes longer than this to finish loading is called out to the model as slow.
const SLOW_ACTION_MS = 3_000;
const AUTOCOMPLETE_WAIT_MS = 600;

// Clicks n times in immediate succession (milliseconds apart, no model call in between).
// Later clicks may legitimately miss (the button became disabled or the page moved on); that's reported, not an error.
// Typed URLs stay on the app under test. Its own API URLs are allowed: a user who knows one can type it too (D11).
export function checkUserUrl(url: URL) {
  if (url.origin !== new URL(BASE_URL).origin) throw new Error("Navigation outside the app under test is not allowed.");
}

// A multi-role replay: every successful action of every role before `beforeStep`, logging in or switching role where
// the run did, and ending on `role` (the finding's account). Actions without a stable locator are left out.
export function fullSteps(actions: RecordedAction[], role: Role, beforeStep: number): ReplayAction[] {
  const steps: ReplayAction[] = [];
  const loggedIn = new Set<Role>();
  let current: Role | null = null;
  for (const a of actions) {
    if (a.step >= beforeStep || !a.ok || !a.role) continue;
    if (a.login) {
      steps.push({ type: "login", role: a.role });
      loggedIn.add(a.role);
      current = a.role;
      continue;
    }
    if (!a.action) continue;
    if (a.role !== current) {
      steps.push(loggedIn.has(a.role) ? { type: "switch_role", role: a.role } : { type: "login", role: a.role });
      loggedIn.add(a.role);
      current = a.role;
    }
    steps.push(a.action);
  }
  if (current !== role) steps.push(loggedIn.has(role) ? { type: "switch_role", role } : { type: "login", role });
  return steps;
}

export async function clickTimes(target: Locator, times: number): Promise<string | void> {
  await target.click({ timeout: 8_000 });
  const missed: string[] = [];
  for (let n = 2; n <= times; n++)
    await target
      .click({ timeout: 1_000, force: true, noWaitAfter: true })
      .catch((e) => missed.push(`click ${n}: ${String(e?.message ?? e).split("\n")[0]}`));
  if (times > 1)
    return missed.length
      ? `Clicked ${times} times; ${missed.join("; ")} (the element was gone or not clickable).`
      : `Clicked ${times} times in quick succession.`;
}

// "Blocked" reasons that are the harness's job, not the app's, and evidence that the app stopped the agent.
const HARNESS_REASONS = /budget|cost|money|spend|time ?(cap|limit|left|ran out)|minutes|context|snapshot|page size|too large|very large|token/i;
const APP_STOPPED = /not permitted|permission|denied|not allowed|cannot|can't|error|failed|invalid|mandatory|required|refused|blocked|not found|missing|disabled/i;

// Share of budget and time that must remain for a finish call to be nudged.
const NUDGE_SHARE = 0.25;

// Whether the run has used its one finish nudge, and whether finish was accepted (which ends the run).
export class FinishGate {
  nudged = false;
  accepted = false;
  plan: string[] = []; // the test plan the agent committed to at the start (test_plan tool)
}

export type Remaining = { usd: number; minutes: number; budgetShare: number; timeShare: number };

export function buildTools(
  browser: BrowserSessions,
  rec: StepRecorder,
  shotsDir: string,
  findings: FindingStore,
  gate: FinishGate,
  remaining: () => Remaining,
  // Key journey ids read from the brief by the harness (e.g. J1, J2, J3); empty when there is no brief.
  journeys: string[] = [],
) {
  async function act(
    input: { phase: string; intent: string },
    action: StepRecord["action"],
    run: () => Promise<string | void>,
    withSnapshot = true,
    // How to replay this step: an action, null if it can't be replayed, "login" for a session
    // start, or undefined for steps that don't change the page (snapshot, finish).
    replay?: ReplayAction | null | "login",
  ): Promise<string> {
    rec.modelDoneAt ??= Date.now();
    let result: string;
    let outcome = "ok";
    const started = Date.now();
    let settled = true;
    try {
      result = (await run()) ?? "done";
      settled = await browser.settle();
    } catch (e) {
      result = explainActionError(e);
      outcome = "action_error";
    }
    const duration_ms = Date.now() - started;
    // The trace keeps the replayable form too, so replays can be rebuilt from a trace later (harness/rebuild-replays.ts).
    if (replay && replay !== "login") action.replay = replay;
    if (replay !== undefined)
      rec.actions.push({ step: rec.step, role: browser.activeRole, ok: outcome === "ok", login: replay === "login", action: replay === "login" ? null : replay });
    const observation = await browser.observe(shotsDir, rec.step, { duration_ms, settled });
    if (!settled) result += ` (The page was still loading ${(duration_ms / 1000).toFixed(1)} s after the action.)`;
    else if (duration_ms > SLOW_ACTION_MS) result += ` (Took ${(duration_ms / 1000).toFixed(1)} s to finish loading.)`;

    const signals = [
      observation.console_errors.length ? `Console errors:\n- ${observation.console_errors.join("\n- ")}` : "",
      observation.failed_requests.length ? `Failed requests:\n- ${observation.failed_requests.join("\n- ")}` : "",
      observation.slow_requests.length ? `Slow requests:\n- ${observation.slow_requests.join("\n- ")}` : "",
      browser.tabList(),
    ].filter(Boolean);
    // The trace keeps exactly what the model was told, minus the (large) page snapshot.
    rec.current = { phase: input.phase, intent: input.intent, action, observation, outcome, result, finding_ids: [] };
    rec.remember(observation);
    rec.outcomes.set(rec.step, { outcome, result, errors: [...observation.console_errors, ...observation.failed_requests] });
    const snap = withSnapshot && browser.activeRole ? await browser.snapshot(action.type === "snapshot" ? "full" : "auto").catch((e) => `(snapshot failed: ${e.message})`) : "";
    return [`[step ${rec.step}] ${result}`, ...signals, snap].filter(Boolean).join("\n\n");
  }

  return {
    login: tool({
      description: "Open a fresh browser session and log in as the given role's test account. Replaces any existing session for that role.",
      inputSchema: z.object({ ...base, role }),
      execute: async (i) => act(i, { type: "login", target: i.role, value: null }, () => browser.login(i.role), true, "login"),
    }),
    switch_role: tool({
      description: "Switch to an already logged-in role's browser session without logging in again.",
      inputSchema: z.object({ ...base, role }),
      execute: async (i) => act(i, { type: "switch_role", target: i.role, value: null }, async () => browser.switchTo(i.role)),
    }),
    navigate: tool({
      description:
        "Go to a path in the app under test, e.g. / or /some/page?x=1. Other sites are not allowed.",
      inputSchema: z.object({ ...base, path: z.string() }),
      execute: async (i) => {
        const url = new URL(i.path, BASE_URL);
        return act(
          i,
          { type: "navigate", target: i.path, value: null },
          async () => {
            checkUserUrl(url);
            const res = await browser.page().goto(url.toString());
            return `Navigated to ${url.pathname} (HTTP ${res?.status() ?? "n/a"})`;
          },
          true,
          { type: "navigate", path: url.pathname + url.search },
        );
      },
    }),
    click: tool({
      description: "Click the element with this ref from the latest snapshot, e.g. e42. Refs change whenever the page changes, so use a ref from the newest snapshot.",
      inputSchema: z.object({
        ...base,
        ref: z.string(),
        times: z.number().int().min(1).max(3).default(1).describe("2 or 3 clicks in immediate succession, like an impatient user double-submitting."),
      }),
      execute: async (i) => {
        const locator = await browser.stableLocator(i.ref);
        return act(
          i,
          { type: "click", target: i.ref, value: i.times > 1 ? `x${i.times}` : null, locator },
          () => clickTimes(browser.locator(i.ref), i.times),
          true,
          locator && { type: "click", locator, times: i.times },
        );
      },
    }),
    type: tool({
      description:
        "Replace the content of a text field (by ref from the newest snapshot) with text. Set press_enter to submit or confirm. Autocomplete fields may show a list of options after typing: click the right option to select it.",
      inputSchema: z.object({ ...base, ref: z.string(), text: z.string(), press_enter: z.boolean().default(false) }),
      execute: async (i) => {
        const locator = await browser.stableLocator(i.ref);
        return act(
          i,
          { type: "type", target: i.ref, value: i.text, locator },
          async () => {
            const field = browser.locator(i.ref);
            await field.fill(i.text, { timeout: 8_000 });
            // Autocomplete lists usually appear after a short debounce; let them render before the
            // snapshot, so the refs the agent sees are the ones it can still click.
            await browser.page().waitForTimeout(AUTOCOMPLETE_WAIT_MS);
            if (i.press_enter) await field.press("Enter");
          },
          true,
          locator && { type: "type", locator, text: i.text, press_enter: i.press_enter },
        );
      },
    }),
    select_option: tool({
      description: "Choose an option in a native <select> dropdown (by ref from the newest snapshot) using the option's visible label.",
      inputSchema: z.object({ ...base, ref: z.string(), option: z.string() }),
      execute: async (i) => {
        const locator = await browser.stableLocator(i.ref);
        return act(
          i,
          { type: "select", target: i.ref, value: i.option, locator },
          async () => {
            await browser.locator(i.ref).selectOption({ label: i.option }, { timeout: 8_000 });
          },
          true,
          locator && { type: "select", locator, option: i.option },
        );
      },
    }),
    press_key: tool({
      description: "Press a keyboard key or shortcut on the current page, e.g. Escape, Enter, Control+s.",
      inputSchema: z.object({ ...base, key: z.string() }),
      execute: async (i) =>
        act(i, { type: "press_key", target: null, value: i.key }, () => browser.page().keyboard.press(i.key), true, { type: "press_key", key: i.key }),
    }),
    go_back: tool({
      description: "Press the browser back button.",
      inputSchema: z.object(base),
      execute: async (i) =>
        act(i, { type: "go_back", target: null, value: null }, async () => void (await browser.page().goBack()), true, { type: "go_back" }),
    }),
    snapshot: tool({
      description:
        "Re-read the whole current page, e.g. after something finished loading. Every action already returns its result and any new console/network errors, plus either the full page or, when you stay on the same page, only the lines that changed (use this tool to see everything). Snapshots older than your last few actions are removed from the conversation, so mention anything you will need later in your intent.",
      inputSchema: z.object(base),
      execute: async (i) => act(i, { type: "snapshot", target: null, value: null }, async () => "Current page:"),
    }),
    reload: tool({
      description: "Reload the current page, like pressing the browser's refresh button (e.g. in the middle of a form or workflow).",
      inputSchema: z.object(base),
      execute: async (i) => act(i, { type: "reload", target: null, value: null }, () => browser.reload(), true, { type: "reload" }),
    }),
    new_tab: tool({
      description:
        "Open another browser tab in the current account's session (same login), at a path or, if omitted, at the current page. Use it to work on the same record in two tabs.",
      inputSchema: z.object({ ...base, path: z.string().optional() }),
      execute: async (i) =>
        act(
          i,
          { type: "new_tab", target: i.path ?? null, value: null },
          async () => {
            if (i.path) checkUserUrl(new URL(i.path, BASE_URL));
            return browser.newTab(i.path);
          },
          true,
          { type: "new_tab", path: i.path ?? null },
        ),
    }),
    switch_tab: tool({
      description: "Switch to another open tab of the current account by its number (1 = first tab).",
      inputSchema: z.object({ ...base, tab: z.number().int().min(1) }),
      execute: async (i) =>
        act(i, { type: "switch_tab", target: String(i.tab), value: null }, async () => browser.switchTab(i.tab), true, { type: "switch_tab", tab: i.tab }),
    }),
    test_plan: tool({
      description:
        "Record your test plan before you start: a short list of what you will test (e.g. each journey as which roles, and what you will probe around it). You are held to it when you finish. Call again to revise it.",
      inputSchema: z.object({ ...base, items: z.array(z.string()).min(1) }),
      execute: async (i) => {
        gate.plan = i.items;
        return act(i, { type: "test_plan", target: null, value: i.items.join(" | ") }, async () => `Plan recorded (${i.items.length} items). Work through it; finish will ask for the status of every key journey.`, false);
      },
    }),
    report_finding: tool({
      description:
        "Record a defect you observed and can reproduce: a deviation from the brief, a broken or confusing behaviour, an error, an accessibility, layout, performance or security problem. One call per distinct defect. Evidence (screenshots, console and network errors, trace step ids) is attached automatically from the steps you cite.",
      inputSchema: z.object({
        ...base,
        title: z.string().describe("Short, specific summary of the defect."),
        severity: z.enum(SEVERITIES),
        category: z.enum(CATEGORIES),
        role: role.describe("The test account the steps use."),
        steps: z.array(z.string()).min(1).describe("Steps from a fresh login as that role, enough for a developer to reproduce it in minutes."),
        expected: z.string(),
        actual: z.string(),
        confidence: z.number().min(0).max(1).describe("How sure you are this is a real defect rather than intended behaviour or your own mistake."),
        evidence_steps: z.array(z.number().int()).default([]).describe("Step numbers (shown as [step N] in results) where the defect is visible."),
        recheck_id: z
          .string()
          .nullable()
          .default(null)
          .describe("If this re-confirms a defect listed in your memory's re-check section, its id (e.g. R02); otherwise null."),
        replay_steps: z
          .array(z.number().int())
          .default([])
          .describe(
            "Step numbers of your actions, in order, that lead from logging in as this role to the defect. The replay starts from a freshly reset app, so include the steps that create the records it needs (opening a record by its URL alone fails: it will not exist). Leave out detours and failed attempts. Empty = replay every action since that login.",
          ),
        check: z
          .discriminatedUnion("kind", [
            z.object({ kind: z.literal("text_visible"), text: z.string() }),
            z.object({ kind: z.literal("text_absent"), text: z.string() }),
            z.object({ kind: z.literal("no_console_error"), contains: z.string() }),
            z.object({ kind: z.literal("no_failed_request"), contains: z.string() }),
            z.object({ kind: z.literal("max_duration_ms"), ms: z.number().int().positive() }),
          ])
          .describe(
            "The CORRECT behaviour a replay verifies after the replay steps; the defect is present when it does not hold. E.g. text_visible with the correct value when a displayed number is wrong, or text_visible with the access-denied message when a page should be blocked. Do not use record ids or document numbers, which change on every replay.",
          ),
      }),
      execute: async (i) => {
        rec.modelDoneAt ??= Date.now();
        const observation = await browser.observe(shotsDir, rec.step);
        rec.remember(observation);
        const action = { type: "report_finding", target: i.category, value: i.title };

        const dup = findings.duplicateOf(i.title);
        if (dup) {
          const result = `Not recorded: same title as ${dup.id} ("${dup.title}"). If this is a different defect, use a title that says how it differs.`;
          rec.current = { phase: i.phase, intent: i.intent, action, observation, outcome: "duplicate_rejected", result, finding_ids: [] };
          return `[step ${rec.step}] ${result}`;
        }

        // Cited steps plus this one; without citations, the last three steps.
        const stepIds = i.evidence_steps.length ? [...new Set([...i.evidence_steps, rec.step])] : rec.history.slice(-3).map((h) => h.step);
        const seen = rec.history.filter((h) => stepIds.includes(h.step)).map((h) => h.observation);
        const unique = (xs: string[]) => [...new Set(xs)];
        const finding = findings.add({
          title: i.title,
          severity: i.severity,
          category: i.category,
          account: { role: i.role, user: ACCOUNTS[i.role].user },
          steps: i.steps,
          expected: i.expected,
          actual: i.actual,
          confidence: i.confidence,
          evidence: {
            trace_steps: stepIds.sort((a, b) => a - b),
            screenshots: unique(seen.map((o) => o.screenshot).filter((s): s is string => !!s)),
            console_errors: unique(seen.flatMap((o) => o.console_errors)),
            failed_requests: unique(seen.flatMap((o) => o.failed_requests)),
          },
          url: observation.url,
          reported_at_step: rec.step,
          recheck_id: i.recheck_id,
        });
        // Replay: the agent's pick, plus every successful action since that role's last login as a fallback.
        const loginAt = rec.actions.filter((a) => a.login && a.ok && a.role === i.role).at(-1)?.step ?? 0;
        const session = rec.actions.filter((a) => a.role === i.role && a.step > loginAt && a.ok && !a.login);
        const fallback = session.flatMap((a) => (a.action ? [a.action] : []));
        const picked = i.replay_steps.map((s) => session.find((a) => a.step === s));
        const unreplayable = [
          ...i.replay_steps.filter((_, k) => !picked[k]?.action),
          ...(i.replay_steps.length ? [] : session.filter((a) => !a.action).map((a) => a.step)),
        ];
        const spec: ReplaySpec = {
          finding_id: finding.id,
          role: i.role,
          steps: i.replay_steps.length ? picked.flatMap((a) => (a?.action ? [a.action] : [])) : fallback,
          fallback_steps: fallback,
          check: i.check,
          unreplayable_steps: unreplayable,
          expect_title: await browser.titleOf(i.role),
          full_steps: fullSteps(rec.actions, i.role, rec.step + 1),
        };
        findings.attachReplay(finding, spec);

        const replayNote = unreplayable.length
          ? ` Replay has ${spec.steps.length} steps; steps ${unreplayable.join(", ")} could not be included (no stable element name, failed, or not in this role's session), so the replay may not reproduce it.`
          : ` Replay has ${spec.steps.length} steps.`;
        const result = `Recorded ${finding.id}.${replayNote}`;
        rec.current = { phase: i.phase, intent: i.intent, action, observation, outcome: "finding_opened", result, finding_ids: [finding.id] };
        return `[step ${rec.step}] ${result}\n\nFindings so far:\n- ${findings.summary().join("\n- ")}`;
      },
    }),
    finish: tool({
      description:
        "Call when the task is complete (or cannot be completed). Summarise what you did and what you observed, and give the status of every key journey in the brief.",
      inputSchema: z.object({
        ...base,
        summary: z.string(),
        journeys: z
          .array(
            z.object({
              id: z.string().describe("Journey id from the brief, e.g. J1."),
              status: z.enum(["completed", "blocked"]),
              note: z.string().default("").describe("For blocked: what in the app stopped you."),
              evidence_step: z
                .number()
                .int()
                .nullable()
                .default(null)
                .describe("For blocked: the [step N] where the app stopped you (an error, a refusal, a missing control)."),
            }),
          )
          .default([])
          .describe(
            "Status of each key journey in the brief: completed, or blocked by the app (with the reason and the step that shows it). A journey left out counts as not attempted; finishing is refused while any are not attempted and there is still time.",
          ),
      }),
      execute: async (i) => {
        const left = remaining();
        const plenty = left.budgetShare > NUDGE_SHARE && left.timeShare > NUDGE_SHARE;
        // The journey list comes from the brief, not from the agent: anything it doesn't account
        // for counts as not attempted. "Blocked" must be the app stopping it, shown by a real step;
        // budget, time and page size are the harness's job and never count as blockers.
        const claims = new Map((i.journeys ?? []).map((j) => [j.id.trim().toUpperCase(), j]));
        const problems = new Map<string, string>();
        const accounted = (id: string) => {
          const c = claims.get(id);
          if (!c) return false;
          if (c.status === "completed") return true;
          const note = c.note?.trim() ?? "";
          const evidence = c.evidence_step != null ? rec.outcomes.get(c.evidence_step) : undefined;
          if (!note) problems.set(id, "blocked needs a reason");
          else if (HARNESS_REASONS.test(note)) problems.set(id, "budget, time and page size are handled for you and are not blockers");
          else if (!evidence) problems.set(id, "blocked needs evidence_step: a step in this run where the app stopped you");
          else if (!(evidence.outcome === "action_error" || evidence.errors.length || APP_STOPPED.test(evidence.result)))
            problems.set(id, `step ${c.evidence_step} shows no error or refusal from the app`);
          else return true;
          return false;
        };
        const completed = journeys.filter((id) => claims.get(id)?.status === "completed");
        const notAttempted = journeys.filter((id) => !accounted(id));
        // Coverage rule (decision D7): while journeys remain unattempted and there is plenty of
        // time left, finish is refused every time. Without a brief there are no journeys, so this never applies.
        const refuse = plenty && notAttempted.length > 0;
        // One nudge per run, same rule for every configuration (decision D4).
        const nudge = !refuse && plenty && !gate.nudged;
        if (nudge) gate.nudged = true;
        if (!refuse && !nudge) gate.accepted = true;
        const planReminder = gate.plan.length ? `\nYour test plan was:\n- ${gate.plan.join("\n- ")}` : "";
        const why = [...problems].map(([id, p]) => `\n- ${id}: ${p}`).join("");
        const message = refuse
          ? `Not finished: ${notAttempted.join(", ")} not attempted yet (each journey needs status completed, or blocked by the app with evidence_step). Continue with ${notAttempted[0]}.${why}${planReminder}`
          : nudge
            ? "Not finished yet. Continue testing what you have not covered, or call finish again to confirm you are done."
            : "Run finished.";
        // The trace keeps every journey's claimed status, reason and evidence step.
        const claimed = journeys.map((id) => {
          const c = claims.get(id);
          return c ? `${id}=${c.status}${c.note ? ` (${c.note.slice(0, 80)}${c.evidence_step != null ? `, step ${c.evidence_step}` : ""})` : ""}` : `${id}=missing`;
        });
        const covered = `completed: ${completed.join(", ") || "none"}; not attempted: ${notAttempted.join(", ") || "none"}${claimed.length ? `; claimed: ${claimed.join("; ")}` : ""}`;
        const out = await act(i, { type: "finish", target: covered, value: i.summary }, async () => message, refuse || nudge);
        if (rec.current) rec.current.outcome = refuse ? "finish_refused" : nudge ? "finish_nudged" : "finished";
        return out;
      },
    }),
  };
}
