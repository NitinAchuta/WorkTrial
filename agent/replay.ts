// Replays a finding in a fresh browser and checks the expected behaviour: exit 0 = holds, 1 = defect present, 2 = replay broke.
//   npm run replay -- runs/<run_id>/replays/F-001.json [--full | --fallback] [--headed]   (--full: on a freshly reset app)
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import type { Page } from "playwright";
import { BrowserSessions, resolveStable, type StableLocator } from "./browser.js";
import { ACCOUNTS, TARGET_NAME, type Role } from "./config.js";
import { clickTimes } from "./tools.js";

export type ReplayAction =
  | { type: "navigate"; path: string }
  | { type: "click"; locator: StableLocator; times?: number }
  | { type: "type"; locator: StableLocator; text: string; press_enter: boolean }
  | { type: "select"; locator: StableLocator; option: string }
  | { type: "press_key"; key: string }
  | { type: "go_back" }
  | { type: "reload" }
  | { type: "new_tab"; path: string | null }
  | { type: "switch_tab"; tab: number }
  // Multi-role replays (full_steps): log in as a role, or return to a role already logged in.
  | { type: "login"; role: Role }
  | { type: "switch_role"; role: Role };

// The *expected* (correct) behaviour. The defect is present when it does not hold.
export type ReplayCheck =
  | { kind: "text_visible"; text: string }
  | { kind: "text_absent"; text: string }
  | { kind: "no_console_error"; contains: string }
  | { kind: "no_failed_request"; contains: string }
  | { kind: "max_duration_ms"; ms: number }
  | { kind: "no_axe_violation"; rule: string }; // used by the scripted crawler baseline

export type ReplaySpec = {
  finding_id: string;
  role: Role;
  steps: ReplayAction[]; // the agent's pick (or the fallback when it picked none)
  fallback_steps: ReplayAction[]; // every successful action since that role's last login
  check: ReplayCheck;
  unreplayable_steps: number[]; // cited steps that had no stable locator or did not succeed
  // Page title when the defect was reported. A replay that ends on a differently titled page did not reach the
  // defect (e.g. a record created during the run doesn't exist after a reset), so it counts as broken, not as proof.
  expect_title?: string | null;
  // Every successful action of every role from the start of the run up to the finding, with the role changes. Records
  // other roles made earlier (e.g. the sales order a Stock defect needs) are rebuilt; run it on a freshly reset app,
  // since it reopens records by the names they got in the original run.
  full_steps?: ReplayAction[];
};

export type ReplayResult = { code: 0 | 1 | 2; detail: string };

export async function runReplay(spec: ReplaySpec, { fallback = false, full = false, headed = false } = {}): Promise<ReplayResult> {
  if (!ACCOUNTS[spec.role]) return { code: 2, detail: `role "${spec.role}" is not an account of target ${TARGET_NAME}; run with the matching --target` };
  if (full && !spec.full_steps?.length) return { code: 2, detail: "no full_steps in this replay" };
  const steps = full ? spec.full_steps! : fallback ? spec.fallback_steps : spec.steps;
  const browser = new BrowserSessions();
  const scratch = mkdtempSync(join(tmpdir(), "replay-"));
  await browser.start({ headed });
  try {
    // A full replay starts with its own login; the others start logged in as the finding's role.
    const firstRole = steps[0]?.type === "login" ? steps[0].role : spec.role;
    try {
      await browser.login(firstRole);
    } catch (e) {
      return { code: 2, detail: `login as ${firstRole} failed: ${firstLine(e)}` };
    }
    await browser.observe(scratch, 0); // discard errors from the login itself
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    let lastStepMs = 0;

    for (const [i, action] of steps.entries()) {
      const started = Date.now();
      try {
        await perform(browser, action);
        await browser.settle();
      } catch (e) {
        return { code: 2, detail: `step ${i + 1} (${action.type}) could not be replayed: ${firstLine(e)}` };
      }
      lastStepMs = Date.now() - started;
      const o = await browser.observe(scratch, i + 1);
      consoleErrors.push(...o.console_errors);
      failedRequests.push(...o.failed_requests);
    }

    const result = await evaluateCheck(spec.check, browser.page(), consoleErrors, failedRequests, lastStepMs);
    // A failed check only proves the defect if the replay reached the page where it was seen; a record made during
    // the run that no longer exists after a reset also fails the check, for the wrong reason.
    const title = await browser.page().title();
    if (result.code === 1 && spec.expect_title && normTitle(title) !== normTitle(spec.expect_title))
      return { code: 2, detail: `replay ended on "${title}", not on "${spec.expect_title}" where the defect was seen` };
    return result;
  } finally {
    await browser.close();
  }
}

async function evaluateCheck(check: ReplayCheck, page: Page, consoleErrors: string[], failedRequests: string[], lastStepMs: number): Promise<ReplayResult> {
  {
    switch (check.kind) {
      case "text_visible":
      case "text_absent": {
        const shown = (await page.locator("body").innerText()).includes(check.text);
        const ok = check.kind === "text_visible" ? shown : !shown;
        return verdict(ok, `expected "${check.text}" to be ${check.kind === "text_visible" ? "shown" : "absent"}`);
      }
      case "no_console_error": {
        const hit = consoleErrors.find((e) => e.includes(check.contains));
        return verdict(!hit, `expected no console error containing "${check.contains}"${hit ? `; got: ${hit}` : ""}`);
      }
      case "no_failed_request": {
        const hit = failedRequests.find((r) => r.includes(check.contains));
        return verdict(!hit, `expected no failed request containing "${check.contains}"${hit ? `; got: ${hit}` : ""}`);
      }
      case "max_duration_ms":
        return verdict(lastStepMs <= check.ms, `expected the last step to finish within ${check.ms} ms; took ${lastStepMs} ms`);
      case "no_axe_violation": {
        const { AxeBuilder } = await import("@axe-core/playwright");
        const found = (await new AxeBuilder({ page }).withRules([check.rule]).analyze()).violations.length;
        return verdict(found === 0, `expected no "${check.rule}" accessibility violation; found ${found}`);
      }
    }
  }
}

async function perform(browser: BrowserSessions, a: ReplayAction) {
  const page = browser.page();
  const find = (l: StableLocator) => resolveStable(page, l);
  switch (a.type) {
    case "login":
      if (browser.activeRole !== a.role) await browser.login(a.role); // the first login already happened
      return;
    case "switch_role":
      browser.switchTo(a.role);
      return;
    case "navigate":
      await page.goto(new URL(a.path, page.url()).toString());
      return;
    case "click":
      await clickTimes(await find(a.locator), a.times ?? 1);
      return;
    case "reload":
      await browser.reload();
      return;
    case "new_tab":
      await browser.newTab(a.path ?? undefined);
      return;
    case "switch_tab":
      browser.switchTab(a.tab);
      return;
    case "type":
      await (await find(a.locator)).fill(a.text, { timeout: 10_000 });
      if (a.press_enter) await (await find(a.locator)).press("Enter");
      return;
    case "select":
      await (await find(a.locator)).selectOption({ label: a.option }, { timeout: 10_000 });
      return;
    case "press_key":
      await page.keyboard.press(a.key);
      return;
    case "go_back":
      await page.goBack();
      return;
  }
}

const verdict = (ok: boolean, detail: string): ReplayResult =>
  ok ? { code: 0, detail: `expected behaviour holds (${detail})` } : { code: 1, detail: `DEFECT PRESENT: ${detail}` };
// Titles may carry an unread-notification count ("(3) Quotation"), generated names of unsaved records
// ("new-sales-invoice-pwrzchqefu") and record numbers that differ between runs ("ACC-SINV-2026-00003"); compare without them.
const normTitle = (t: string) =>
  t
    .replace(/^\(\d+\)\s*/, "")
    .replace(/new-[a-z-]+-[a-z]{6,}/gi, "new")
    .replace(/[\w-]*\d[\w-]*/g, "#")
    .trim();
const firstLine = (e: unknown) => String((e as Error)?.message ?? e).replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0];

// CLI entry point
if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { fallback: { type: "boolean", default: false }, full: { type: "boolean", default: false }, headed: { type: "boolean", default: false }, target: { type: "string", default: "erpnext" } }, // target is read by agent/config.ts
  });
  if (!positionals[0]) {
    console.error("Usage: npm run replay -- <path/to/F-001.json> [--full | --fallback] [--headed]  (--full: reset the app first)");
    process.exit(2);
  }
  const spec = JSON.parse(readFileSync(positionals[0], "utf8")) as ReplaySpec;
  const result = await runReplay(spec, values);
  console.log(`${spec.finding_id}: ${result.detail}`);
  process.exit(result.code);
}
