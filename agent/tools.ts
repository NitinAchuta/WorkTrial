import { tool } from "ai";
import { z } from "zod";
import { BASE_URL } from "./config.js";
import type { BrowserSessions, Observation } from "./browser.js";

export const PHASES = ["explore", "journey", "review", "report"] as const;

// Every tool call must say which phase it belongs to and why it is being made.
// That is what lets a reviewer answer "why did the agent take step N?" from the trace.
const base = {
  phase: z.enum(PHASES).describe("Which phase of testing this action belongs to."),
  intent: z.string().describe("One sentence: what you are checking or trying to achieve with this action."),
};
const role = z.enum(["sales", "stock", "accounts"]);

export type StepRecord = {
  phase: string;
  intent: string;
  action: { type: string; target: string | null; value: string | null };
  observation: Observation;
  outcome: string;
  result: string;
};

// Collects what happened during the current model step so run.ts can join it with token usage.
export class StepRecorder {
  step = 0;
  stepStartedAt = 0;
  // When the model finished deciding (first tool started), so latency excludes browser time.
  modelDoneAt: number | null = null;
  current: StepRecord | null = null;
  take() {
    const r = this.current;
    this.current = null;
    return r;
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

export function buildTools(browser: BrowserSessions, rec: StepRecorder, shotsDir: string) {
  async function act(
    input: { phase: string; intent: string },
    action: StepRecord["action"],
    run: () => Promise<string | void>,
    withSnapshot = true,
  ): Promise<string> {
    rec.modelDoneAt ??= Date.now();
    let result: string;
    let outcome = "ok";
    try {
      result = (await run()) ?? "done";
      await browser.settle();
    } catch (e) {
      result = explainActionError(e);
      outcome = "action_error";
    }
    const observation = await browser.observe(shotsDir, rec.step);

    const signals = [
      observation.console_errors.length ? `Console errors:\n- ${observation.console_errors.join("\n- ")}` : "",
      observation.failed_requests.length ? `Failed requests:\n- ${observation.failed_requests.join("\n- ")}` : "",
    ].filter(Boolean);
    // The trace keeps exactly what the model was told, minus the (large) page snapshot.
    rec.current = { phase: input.phase, intent: input.intent, action, observation, outcome, result };
    const snap = withSnapshot && browser.activeRole ? await browser.snapshot().catch((e) => `(snapshot failed: ${e.message})`) : "";
    return [result, ...signals, snap].filter(Boolean).join("\n\n");
  }

  return {
    login: tool({
      description: "Open a fresh browser session and log in as the given role's test account. Replaces any existing session for that role.",
      inputSchema: z.object({ ...base, role }),
      execute: async (i) => act(i, { type: "login", target: i.role, value: null }, () => browser.login(i.role)),
    }),
    switch_role: tool({
      description: "Switch to an already logged-in role's browser session without logging in again.",
      inputSchema: z.object({ ...base, role }),
      execute: async (i) => act(i, { type: "switch_role", target: i.role, value: null }, async () => browser.switchTo(i.role)),
    }),
    navigate: tool({
      description: "Go to a path in the app, e.g. /desk or /desk/quotation/new. Only paths on the app under test are allowed.",
      inputSchema: z.object({ ...base, path: z.string() }),
      execute: async (i) =>
        act(i, { type: "navigate", target: i.path, value: null }, async () => {
          const url = new URL(i.path, BASE_URL);
          if (url.origin !== new URL(BASE_URL).origin) throw new Error("Navigation outside the app under test is not allowed.");
          const res = await browser.page().goto(url.toString());
          return `Navigated to ${url.pathname} (HTTP ${res?.status() ?? "n/a"})`;
        }),
    }),
    click: tool({
      description: "Click the element with this ref from the latest snapshot, e.g. e42.",
      inputSchema: z.object({ ...base, ref: z.string() }),
      execute: async (i) => act(i, { type: "click", target: i.ref, value: null }, () => browser.locator(i.ref).click({ timeout: 8_000 })),
    }),
    type: tool({
      description:
        "Replace the content of a text field (by ref) with text. Set press_enter to submit or confirm. ERPNext link fields show a dropdown after typing: take a snapshot and click the right option.",
      inputSchema: z.object({ ...base, ref: z.string(), text: z.string(), press_enter: z.boolean().default(false) }),
      execute: async (i) =>
        act(i, { type: "type", target: i.ref, value: i.text }, async () => {
          const field = browser.locator(i.ref);
          await field.fill(i.text, { timeout: 8_000 });
          if (i.press_enter) await field.press("Enter");
        }),
    }),
    select_option: tool({
      description: "Choose an option in a native <select> dropdown (by ref) using the option's visible label.",
      inputSchema: z.object({ ...base, ref: z.string(), option: z.string() }),
      execute: async (i) =>
        act(i, { type: "select", target: i.ref, value: i.option }, async () => {
          await browser.locator(i.ref).selectOption({ label: i.option }, { timeout: 8_000 });
        }),
    }),
    press_key: tool({
      description: "Press a keyboard key or shortcut on the current page, e.g. Escape, Enter, Control+s.",
      inputSchema: z.object({ ...base, key: z.string() }),
      execute: async (i) => act(i, { type: "press_key", target: null, value: i.key }, () => browser.page().keyboard.press(i.key)),
    }),
    go_back: tool({
      description: "Press the browser back button.",
      inputSchema: z.object(base),
      execute: async (i) => act(i, { type: "go_back", target: null, value: null }, async () => void (await browser.page().goBack())),
    }),
    snapshot: tool({
      description: "Re-read the current page (use after waiting for something to load).",
      inputSchema: z.object(base),
      execute: async (i) => act(i, { type: "snapshot", target: null, value: null }, async () => "Current page:"),
    }),
    finish: tool({
      description: "Call when the task is complete (or cannot be completed). Summarise what you did and what you observed.",
      inputSchema: z.object({ ...base, summary: z.string() }),
      execute: async (i) => act(i, { type: "finish", target: null, value: i.summary }, async () => "Run finished.", false),
    }),
  };
}
