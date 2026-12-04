// Scripted baseline (no model): crawls the app per role and runs standard checks; writes findings, replays and a trace like the agent.
//   npx tsx baselines/crawler.ts --run-id eval/crawler_1 [--snapshot v1] [--minutes 25] [--pages-per-role 60] [--seed 1]
// Checks: console/page errors, failed requests, broken links, slow pages, accessibility (axe, serious/critical),
// and random-input form fuzzing. Similar problems are grouped into one finding.
import { AxeBuilder } from "@axe-core/playwright";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ACCOUNTS, BASE_URL, TARGET_NAME, type Role } from "../agent/config.js";
import { BrowserSessions, type Observation, type StableLocator } from "../agent/browser.js";
import { FindingStore, type Finding } from "../agent/findings.js";
import type { ReplayAction, ReplayCheck, ReplaySpec } from "../agent/replay.js";
import { Trace } from "../agent/trace.js";

const { values: args } = parseArgs({
  options: {
    "run-id": { type: "string" },
    snapshot: { type: "string", default: "unknown" },
    minutes: { type: "string", default: "25" },
    "pages-per-role": { type: "string", default: "60" },
    "fuzz-pages-per-role": { type: "string", default: "8" },
    seed: { type: "string", default: "1" },
    overwrite: { type: "boolean", default: false },
    target: { type: "string", default: "erpnext" }, // read by agent/config.ts
  },
});

const runId = args["run-id"] ?? `crawler_${Date.now()}`;
if (existsSync(join("runs", runId))) {
  if (!args.overwrite) throw new Error(`Run ${runId} already exists; pick a new --run-id or pass --overwrite`);
  rmSync(join("runs", runId), { recursive: true, force: true });
}
const TIME_CAP_MS = Number(args.minutes) * 60_000;
const PAGES_PER_ROLE = Number(args["pages-per-role"]);
const FUZZ_PAGES_PER_ROLE = Number(args["fuzz-pages-per-role"]);
const MAX_FINDINGS = 30;
const SLOW_PAGE_MS = 3_000;
const SKIP = /logout|log-out|signout|sign-out|\.(pdf|png|jpe?g|zip|csv|xlsx?)(\?|$)|[?&](format|download)=/i;
const FUZZ_VALUES = ["", "x".repeat(5000), "-1", "1e309", "0", "Zoë 🚀 测试", "<script>alert(1)</script>", "' OR '1'='1", "9999999999999999"];
const SUBMIT = /^(save|submit|create|add|ok|update|confirm|search)$/i;

// Deterministic pseudo-random numbers, so the same seed gives the same fuzz inputs.
let rngState = Number(args.seed) >>> 0 || 1;
const rand = () => ((rngState = (rngState * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

const trace = new Trace(runId);
const findings = new FindingStore(trace.dir);
const browser = new BrowserSessions();
const startedAt = Date.now();
const timeUp = () => Date.now() - startedAt > TIME_CAP_MS;
let step = 0;
let stopReason = "completed";

// Groups: one finding per kind of problem (e.g. one per axe rule), listing every page it was seen on.
type Group = {
  key: string;
  title: string;
  severity: Finding["severity"];
  category: Finding["category"];
  role: Role;
  pages: Set<string>;
  firstStep: number;
  evidence: Observation;
  expected: string;
  actual: string;
  replay: { steps: ReplayAction[]; check: ReplayCheck };
};
const groups = new Map<string, Group>();
// For grouping keys only: drop the host and numbers so the same problem on different records groups together.
const norm = (s: string) => s.replace(/https?:\/\/[^/\s]+/g, "").replace(/\d+/g, "N").replace(/\s+/g, " ").slice(0, 160);
// For titles: drop the host but keep status codes and ids readable.
const readable = (s: string) => s.replace(/https?:\/\/[^/\s]+/g, "").replace(/\s+/g, " ");
// The URL path of a recorded failed request ("POST http://host/api/save?x=1 -> 500" -> "/api/save"),
// which is what a replay looks for: recorded requests include the full address.
const requestPath = (r: string) => {
  try {
    return new URL(r.split(" ")[1]).pathname;
  } catch {
    return r.split(" -> ")[0];
  }
};
// Chrome logs a console error for every failed resource; those are already reported as failed requests.
const DUPLICATE_CONSOLE = /^Failed to load resource/;

function note(g: Omit<Group, "pages" | "firstStep" | "evidence">, page: string, obs: Observation) {
  const existing = groups.get(g.key);
  if (existing) return void existing.pages.add(page);
  if (groups.size >= MAX_FINDINGS) return;
  groups.set(g.key, { ...g, pages: new Set([page]), firstStep: step, evidence: obs });
}

function record(role: Role, type: string, target: string | null, value: string | null, obs: Observation, outcome: string, result: string) {
  trace.write({
    run_id: runId,
    step,
    ts: new Date().toISOString(),
    phase: "explore",
    intent: `crawl as ${role}: ${type} ${target ?? ""}`.trim(),
    action: { type, target, value },
    observation: { ...obs, result },
    model_call: { model: "none", input_tokens: 0, cached_input_tokens: 0, cache_write_tokens: 0, output_tokens: 0, cost_usd: 0, latency_ms: 0 },
    budget_remaining_usd: 0,
    outcome,
    finding_ids: [],
  });
}

const pathOf = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

async function visit(role: Role, path: string) {
  step++;
  const started = Date.now();
  let status: number | null = null;
  let outcome = "ok";
  try {
    status = (await browser.page().goto(new URL(path, BASE_URL).toString(), { timeout: 20_000 }))?.status() ?? null;
  } catch (e) {
    outcome = "action_error";
  }
  const settled = await browser.settle();
  const duration_ms = Date.now() - started;
  const obs = await browser.observe(trace.shotsDir, step, { duration_ms, settled });
  record(role, "navigate", path, null, obs, outcome, `HTTP ${status ?? "n/a"} in ${duration_ms} ms`);
  const nav: ReplayAction[] = [{ type: "navigate", path }];

  if (status !== null && status >= 400)
    note(
      { key: `broken:${status}:${path}`, title: `Link target returns HTTP ${status}: ${path}`, severity: "minor", category: "functional", role,
        expected: "Linked page loads", actual: `HTTP ${status}`, replay: { steps: nav, check: { kind: "no_failed_request", contains: `${path} -> ${status}` } } },
      path, obs);
  for (const e of obs.console_errors.filter((e) => !DUPLICATE_CONSOLE.test(e)))
    note(
      { key: `console:${norm(e)}`, title: `Console error: ${e.slice(0, 100)}`, severity: e.startsWith("pageerror") ? "major" : "minor", category: "console_network", role,
        expected: "No console errors", actual: e, replay: { steps: nav, check: { kind: "no_console_error", contains: e.replace(/^pageerror: /, "").slice(0, 60) } } },
      path, obs);
  // The page's own HTTP error is already reported as a broken link above.
  const ownResponse = (r: string) => status !== null && r.endsWith(` -> ${status}`) && new URL(r.split(" ")[1]).pathname === path.split("?")[0];
  for (const r of obs.failed_requests.filter((r) => !ownResponse(r)))
    note(
      { key: `request:${norm(r)}`, title: `Failed request: ${readable(r).split("?")[0].slice(0, 100)}`, severity: / -> 5\d\d$/.test(r) ? "major" : "minor", category: "console_network", role,
        expected: "Requests succeed", actual: r, replay: { steps: nav, check: { kind: "no_failed_request", contains: requestPath(r) } } },
      path, obs);
  if (duration_ms > SLOW_PAGE_MS && outcome === "ok")
    note(
      { key: `slow:${path.split("?")[0]}`, title: `Slow page: ${path.split("?")[0]} took ${(duration_ms / 1000).toFixed(1)} s`, severity: "minor", category: "performance", role,
        expected: `Loads within ${SLOW_PAGE_MS / 1000} s`, actual: `${duration_ms} ms`, replay: { steps: nav, check: { kind: "max_duration_ms", ms: SLOW_PAGE_MS } } },
      path, obs);

  try {
    const axe = await new AxeBuilder({ page: browser.page() }).withTags(["wcag2a", "wcag2aa"]).analyze();
    for (const v of axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical"))
      note(
        { key: `axe:${v.id}`, title: `Accessibility: ${v.help}`, severity: v.impact === "critical" ? "major" : "minor", category: "accessibility", role,
          expected: `No "${v.id}" violations`, actual: `${v.nodes.length} element(s), e.g. ${v.nodes[0]?.target?.join(" ") ?? ""}`, replay: { steps: nav, check: { kind: "no_axe_violation", rule: v.id } } },
        path, obs);
  } catch {
    // axe can fail on pages that navigate away mid-scan; the page is still crawled
  }
  return outcome === "ok";
}

// Same-origin links on the current page, minus logout/downloads; hash-only links ignored.
async function links(): Promise<string[]> {
  const origin = new URL(BASE_URL).origin;
  const hrefs: string[] = await browser.page().$$eval("a[href]", (as) => as.map((a) => (a as HTMLAnchorElement).href));
  return [...new Set(hrefs.filter((h) => h.startsWith(origin) && !SKIP.test(h)).map((h) => pathOf(h.split("#")[0])))];
}

// Fills every visible textbox with one fuzz value and submits; reports server errors and crashes it causes.
async function fuzz(role: Role, path: string) {
  const snap = await browser.snapshot();
  const boxes = [...snap.matchAll(/- textbox "[^"]*"[^\n]*\[ref=([a-z0-9]+)\]/g)].map((m) => m[1]).slice(0, 6);
  if (!boxes.length) return;
  const value = pick(FUZZ_VALUES);
  const steps: ReplayAction[] = [{ type: "navigate", path }];
  step++;
  const started = Date.now();
  for (const ref of boxes) {
    const locator = await browser.stableLocator(ref);
    await browser.locator(ref).fill(value, { timeout: 3_000 }).then(
      () => locator && steps.push({ type: "type", locator, text: value, press_enter: false }),
      () => {},
    );
  }
  const button = [...snap.matchAll(/- button "([^"]+)"[^\n]*\[ref=([a-z0-9]+)\]/g)].find((m) => SUBMIT.test(m[1].trim()));
  let submitted = "Enter";
  if (button) {
    const locator: StableLocator | null = await browser.stableLocator(button[2]);
    await browser.locator(button[2]).click({ timeout: 3_000 }).catch(() => {});
    if (locator) steps.push({ type: "click", locator });
    submitted = `"${button[1]}"`;
  } else {
    await browser.page().keyboard.press("Enter").catch(() => {});
    steps.push({ type: "press_key", key: "Enter" });
  }
  const settled = await browser.settle();
  const obs = await browser.observe(trace.shotsDir, step, { duration_ms: Date.now() - started, settled });
  const shown = JSON.stringify(value.length > 40 ? value.slice(0, 20) + `… (${value.length} chars)` : value);
  record(role, "fuzz", path, shown, obs, "ok", `filled ${boxes.length} field(s) with ${shown}, submitted with ${submitted}`);
  for (const r of obs.failed_requests.filter((r) => / -> 5\d\d$/.test(r)))
    note(
      { key: `fuzz5xx:${norm(r)}`, title: `Server error after submitting ${shown} on ${path.split("?")[0]}`, severity: "major", category: "functional", role,
        expected: "Invalid input is rejected with a message, not a server error", actual: r,
        replay: { steps, check: { kind: "no_failed_request", contains: requestPath(r) } } },
      path, obs);
  for (const e of obs.console_errors.filter((e) => e.startsWith("pageerror")))
    note(
      { key: `fuzzjs:${norm(e)}`, title: `Script crash after submitting ${shown} on ${path.split("?")[0]}`, severity: "major", category: "functional", role,
        expected: "No script errors on invalid input", actual: e, replay: { steps, check: { kind: "no_console_error", contains: e.replace(/^pageerror: /, "").slice(0, 60) } } },
      path, obs);
}

await browser.start();
try {
  for (const role of Object.keys(ACCOUNTS) as Role[]) {
    if (timeUp()) break;
    step++;
    await browser.login(role);
    const landing = pathOf(browser.page().url());
    record(role, "login", role, null, await browser.observe(trace.shotsDir, step), "ok", `Logged in as ${role}`);
    const queue = [landing];
    const seen = new Set(queue);
    let visited = 0;
    let fuzzed = 0;
    while (queue.length && visited < PAGES_PER_ROLE && !timeUp()) {
      const path = queue.shift()!;
      visited++;
      if (!(await visit(role, path))) continue;
      for (const l of await links()) {
        if (seen.has(l)) continue;
        seen.add(l);
        queue.push(l);
      }
      if (fuzzed < FUZZ_PAGES_PER_ROLE && !timeUp()) {
        fuzzed++;
        await fuzz(role, path).catch(() => {});
      }
    }
    console.log(`${role}: visited ${visited} pages, fuzzed ${fuzzed}, ${groups.size} problem groups so far`);
  }
  if (timeUp()) stopReason = "time_cap";
} catch (e) {
  stopReason = `error: ${(e as Error).message.split("\n")[0]}`;
  console.error(e);
} finally {
  for (const g of groups.values()) {
    const pages = [...g.pages];
    const f = findings.add({
      title: g.pages.size > 1 ? `${g.title} (on ${g.pages.size} pages)` : g.title,
      severity: g.severity,
      category: g.category,
      account: { role: g.role, user: ACCOUNTS[g.role].user },
      steps: [`Log in as ${ACCOUNTS[g.role].user}`, `Open ${pages[0]}`, ...(pages.length > 1 ? [`Also seen on: ${pages.slice(1, 6).join(", ")}`] : [])],
      expected: g.expected,
      actual: g.actual,
      confidence: 0.6,
      evidence: {
        trace_steps: [g.firstStep],
        screenshots: g.evidence.screenshot ? [g.evidence.screenshot] : [],
        console_errors: g.evidence.console_errors,
        failed_requests: g.evidence.failed_requests,
      },
      url: pages[0],
      reported_at_step: g.firstStep,
      recheck_id: null,
    });
    const spec: ReplaySpec = { finding_id: f.id, role: g.role, steps: g.replay.steps, fallback_steps: g.replay.steps, check: g.replay.check, unreplayable_steps: [] };
    findings.attachReplay(f, spec);
  }
  trace.writeJson("summary.json", {
    run_id: runId,
    config: "crawler",
    target: TARGET_NAME,
    snapshot: args.snapshot,
    model: "none",
    budget_usd: 0,
    time_cap_min: Number(args.minutes),
    spent_usd: 0,
    steps: step,
    stop_reason: stopReason,
    elapsed_s: Math.round((Date.now() - startedAt) / 1000),
    finish_summary: null,
    findings: findings.summary(),
    memory: { mode: "none" },
  });
  await browser.close();
  console.log(`\nCrawler ${runId}: ${stopReason}, ${step} steps, ${findings.findings.length} findings. Output in ${trace.dir}`);
  if (stopReason.startsWith("error")) process.exitCode = 3;
}
