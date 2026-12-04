import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { join } from "node:path";
import { ACCOUNTS, BASE_URL, LOGIN_FORM, type Role } from "./config.js";

const SNAPSHOT_CHAR_LIMIT = 15_000;

export type Observation = {
  url: string | null;
  status: number | null;
  screenshot: string | null;
  console_errors: string[];
  failed_requests: string[];
  slow_requests: string[]; // requests that took longer than SLOW_REQUEST_MS
  duration_ms: number | null; // action until the page went quiet (or gave up waiting)
  settled: boolean | null; // false = still loading when we stopped waiting
};

// Every tab of a role shares the same login (one browser context per role).
type Session = { context: BrowserContext; pages: Page[]; tab: number };

export const SLOW_REQUEST_MS = 2_000;
const SETTLE_TIMEOUT_MS = 5_000;
const QUIET_MS = 500; // no requests in flight for this long = the page has settled
const LONG_LIVED = /socket\.io|sockjs|\/eventsource|\/events\b|long-?poll/i; // never "finish"

// How a replay finds an element again: by ARIA role + accessible name (how a user would), or, for elements with no
// accessible name (e.g. ERPNext form fields, whose labels are not linked to their inputs), by a stable attribute
// selector and optional text, counting only visible matches.
export type StableLocator = { role: string; name: string; nth: number } | { css: string; text?: string; nth: number };

// Resolves a StableLocator on a page; shared by the replay runner and tests.
export function findStable(page: Page, l: StableLocator) {
  if ("css" in l) {
    const base = page.locator(l.css).filter({ visible: true });
    // Exact text: a plain hasText would also match every ancestor that contains it.
    // The page side collapsed whitespace; Playwright matches raw text, so any run of whitespace may stand for a space.
    const exact = l.text && new RegExp(`^\\s*${l.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")}\\s*$`);
    return (exact ? base.filter({ hasText: exact }) : base).nth(l.nth);
  }
  return page.getByRole(l.role as Parameters<Page["getByRole"]>[0], { name: l.name, exact: true }).nth(l.nth);
}

// Like findStable, but when an anchored selector with text finds nothing (its anchor was a name the app generates
// per page load, e.g. ERPNext's new-quotation-item-atfkrjwubo), falls back to the element's tag and exact text.
export async function resolveStable(page: Page, l: StableLocator, waitMs = 3_000) {
  const primary = findStable(page, l);
  if (!("css" in l) || !l.text || !l.css.includes(" ")) return primary;
  if (await primary.waitFor({ state: "visible", timeout: waitMs }).then(() => true, () => false)) return primary;
  const relaxed = findStable(page, { css: l.css.split(" ").at(-1)!, text: l.text, nth: 0 });
  return (await relaxed.count()) > l.nth ? findStable(page, { ...l, css: l.css.split(" ").at(-1)! }) : relaxed;
}
const SNAPSHOT_LINE = /^\s*- (\w+)(?: "((?:[^"\\]|\\.)*)")?/;
const UNNAMEABLE_ROLES = new Set(["generic", "text", "group", "none", "paragraph"]);
const unescapeName = (s: string) => s.replace(/\\(.)/g, "$1");

const MAX_DIFFS_IN_A_ROW = 2;
const MAX_DIFF_SHARE = 0.4; // above this share of changed lines, a full page is clearer than a diff

// Lines only in `after` (added) and only in `before` (removed), counting duplicates.
export function lineDiff(before: string[], after: string[]) {
  // Each line of one side "uses up" one identical line of the other; what is left over changed.
  const unmatched = (lines: string[], other: string[]) => {
    const available = new Map<string, number>();
    for (const l of other) available.set(l, (available.get(l) ?? 0) + 1);
    return lines.filter((l) => {
      const n = available.get(l) ?? 0;
      if (n === 0) return true;
      available.set(l, n - 1);
      return false;
    });
  };
  return { added: unmatched(after, before), removed: unmatched(before, after) };
}

// A container with no name, no text and nothing to click: pure nesting.
const BARE_WRAPPER = /^- generic(?: \[(?:ref=[^\]]+|active)\])*:?$/;

// Removes bare wrapper lines and re-indents their children one level up, so deep <div> nesting
// stops inflating every page. Anything with text, a name, a state or a click cursor is kept with
// its ref, so the agent can still read and act on everything it could before.
export function compactSnapshot(snap: string): string {
  const out: string[] = [];
  const dropped: number[] = []; // depths of removed wrappers that are ancestors of the current line
  for (const line of snap.split("\n")) {
    const depth = (line.length - line.trimStart().length) / 2;
    while (dropped.length && dropped[dropped.length - 1] >= depth) dropped.pop();
    const text = line.trim();
    if (BARE_WRAPPER.test(text)) {
      dropped.push(depth);
      continue;
    }
    out.push("  ".repeat(Math.max(0, depth - dropped.length)) + text);
  }
  return out.join("\n");
}

// Owns the browser, one isolated context per role, and the event buffers that
// feed each trace step's observation.
export class BrowserSessions {
  private browser!: Browser;
  private sessions = new Map<Role, Session>();
  private active: Role | null = null;
  private consoleErrors: string[] = [];
  private failedRequests: string[] = [];
  private slowRequests: string[] = [];
  private requestStarts = new WeakMap<object, number>();
  private inFlight = new WeakMap<Page, number>();
  private lastDocStatus: number | null = null;
  private lastSnapshot = "";
  private lastView: { key: string; lines: string[] } | null = null; // what the agent was last shown
  private diffsInARow = 0;

  // Headless by default (container); headed opens a visible, slowed-down window for watching locally.
  async start({ headed = false } = {}) {
    this.browser = await chromium.launch({ headless: !headed, slowMo: headed ? 300 : 0 });
  }

  async close() {
    await this.browser?.close();
  }

  get activeRole() {
    return this.active;
  }

  page(): Page {
    if (!this.active) throw new Error("No active session. Call login first.");
    const s = this.sessions.get(this.active)!;
    return s.pages[s.tab];
  }

  // Fresh context per login, so every role starts from a clean session.
  async login(role: Role): Promise<string> {
    await this.sessions.get(role)?.context.close();
    const context = await this.browser.newContext({ viewport: { width: 1366, height: 860 } });
    const page = await context.newPage();
    this.watch(page);
    this.sessions.set(role, { context, pages: [page], tab: 0 });
    this.active = role;

    const { user, password } = ACCOUNTS[role];
    await page.goto(`${BASE_URL}/login`);
    await page.getByRole("textbox", { name: LOGIN_FORM.user }).fill(user);
    await page.getByRole("textbox", { name: LOGIN_FORM.password }).fill(password);
    if (LOGIN_FORM.submit) await page.getByRole("button", { name: LOGIN_FORM.submit }).click();
    else await page.getByRole("textbox", { name: LOGIN_FORM.password }).press("Enter");
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45_000 });
    await this.settle();
    return `Logged in as ${role} (${user}).`;
  }

  // Title of a role's current tab (null without a session), e.g. to record where a defect was seen.
  async titleOf(role: Role): Promise<string | null> {
    const s = this.sessions.get(role);
    return s ? s.pages[s.tab].title().catch(() => null) : null;
  }

  switchTo(role: Role) {
    if (!this.sessions.has(role)) throw new Error(`No session for ${role}. Call login first.`);
    this.active = role;
  }

  // Opens another tab in the current role's session (same login), at path or at the current page.
  async newTab(path?: string): Promise<string> {
    const s = this.sessions.get(this.requireRole())!;
    const url = new URL(path ?? this.page().url(), BASE_URL);
    if (url.origin !== new URL(BASE_URL).origin) throw new Error("Tabs may only open pages of the app under test.");
    const page = await s.context.newPage();
    this.watch(page);
    s.pages.push(page);
    s.tab = s.pages.length - 1;
    await page.goto(url.toString());
    return `Opened tab ${s.tab + 1} at ${url.pathname}. ${this.tabList()}`;
  }

  switchTab(tab: number): string {
    const s = this.sessions.get(this.requireRole())!;
    if (tab < 1 || tab > s.pages.length) throw new Error(`No tab ${tab}; this session has ${s.pages.length} tab(s).`);
    s.tab = tab - 1;
    return `Switched to tab ${tab}. ${this.tabList()}`;
  }

  async reload(): Promise<string> {
    const res = await this.page().reload();
    return `Reloaded ${new URL(this.page().url()).pathname} (HTTP ${res?.status() ?? "n/a"})`;
  }

  tabList(): string {
    const s = this.active && this.sessions.get(this.active);
    if (!s || s.pages.length < 2) return "";
    return "Tabs: " + s.pages.map((p, i) => `${i + 1}${i === s.tab ? " (current)" : ""} ${new URL(p.url()).pathname}`).join(", ");
  }

  private requireRole(): Role {
    if (!this.active) throw new Error("No active session. Call login first.");
    return this.active;
  }

  private watch(page: Page) {
    // Requests in flight per page, so settle() can wait for what an action started (e.g. a save).
    // Long-lived live-update connections never finish and are not counted.
    const counted = (r: { url(): string; resourceType(): string }) => !LONG_LIVED.test(r.url()) && !["websocket", "eventsource"].includes(r.resourceType());
    this.inFlight.set(page, 0);
    page.on("request", (r) => {
      this.requestStarts.set(r, Date.now());
      if (counted(r)) this.inFlight.set(page, (this.inFlight.get(page) ?? 0) + 1);
    });
    const done = (r: Parameters<typeof counted>[0]) => {
      if (counted(r)) this.inFlight.set(page, Math.max(0, (this.inFlight.get(page) ?? 1) - 1));
    };
    page.on("requestfailed", done);
    page.on("requestfinished", (r) => {
      done(r);
      const ms = Date.now() - (this.requestStarts.get(r) ?? Date.now());
      if (ms > SLOW_REQUEST_MS) this.slowRequests.push(`${r.method()} ${r.url()} took ${ms} ms`);
    });
    page.on("console", (m) => {
      if (m.type() === "error") this.consoleErrors.push(m.text().slice(0, 300));
    });
    page.on("pageerror", (e) => this.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`));
    page.on("requestfailed", (r) => this.failedRequests.push(`${r.method()} ${r.url()} -> ${r.failure()?.errorText}`));
    page.on("response", (r) => {
      if (r.status() >= 400) this.failedRequests.push(`${r.request().method()} ${r.url()} -> ${r.status()}`);
      if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) this.lastDocStatus = r.status();
    });
  }

  // Single-page apps keep loading after clicks; wait briefly for the network to go quiet.
  // Returns false if the page was still busy when we stopped waiting.
  // Playwright's "networkidle" load state is reached once per page load, so after a click it would
  // return at once. Instead, wait until no counted request has been in flight for QUIET_MS.
  async settle(): Promise<boolean> {
    if (!this.active) return true; // nothing open yet (e.g. finish before any login)
    const page = this.page();
    await page.waitForLoadState("load", { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});
    const started = Date.now();
    let quietSince: number | null = null;
    while (Date.now() - started < SETTLE_TIMEOUT_MS) {
      if ((this.inFlight.get(page) ?? 0) === 0) {
        quietSince ??= Date.now();
        if (Date.now() - quietSince >= QUIET_MS) return true;
      } else quietSince = null;
      await page.waitForTimeout(50).catch(() => {});
    }
    return false;
  }

  // "full" returns the whole (compacted) page. "auto" returns only the lines that changed since the
  // previous snapshot when the agent is still on the same page, which is most actions (typing a
  // field changes a few lines but the page is thousands). A full page is sent again after
  // navigation, after large changes, or after MAX_DIFFS_IN_A_ROW diffs, so a recent complete copy
  // always remains within the tool results that context clearing keeps.
  async snapshot(mode: "auto" | "full" = "full"): Promise<string> {
    const page = this.page();
    const snap = await page.ariaSnapshot({ mode: "ai" });
    this.lastSnapshot = snap; // full, untruncated: used to turn refs into stable locators
    const header = `URL: ${page.url()}\nTitle: ${await page.title()}\n`;
    const compact = compactSnapshot(snap);
    const lines = compact.split("\n");
    const s = this.sessions.get(this.active!)!;
    const key = `${this.active}|${s.tab}|${page.url()}`;

    if (mode === "auto" && this.lastView?.key === key && this.diffsInARow < MAX_DIFFS_IN_A_ROW) {
      const { added, removed } = lineDiff(this.lastView.lines, lines);
      if (added.length + removed.length <= Math.max(20, lines.length * MAX_DIFF_SHARE)) {
        this.lastView = { key, lines };
        this.diffsInARow++;
        if (!added.length && !removed.length) return header + "(No visible change on the page.)";
        return (
          header +
          "Changes on this page since the previous snapshot (unchanged parts omitted; use the snapshot tool for the full page):\n" +
          [...removed.map((l) => `- ${l.trim().replace(/^- /, "")}`), ...added.map((l) => `+ ${l.trim().replace(/^- /, "")}`)].join("\n")
        );
      }
    }
    this.lastView = { key, lines };
    this.diffsInARow = 0;
    return header + (compact.length > SNAPSHOT_CHAR_LIMIT ? compact.slice(0, SNAPSHOT_CHAR_LIMIT) + "\n... (truncated)" : compact);
  }

  locator(ref: string) {
    return this.page().locator(`aria-ref=${ref.replace(/^@/, "")}`);
  }

  // Refs (e42) only live until the next snapshot. For replays, describe the element the
  // way a user would find it again: ARIA role + accessible name (+ index among identical
  // matches), read from the snapshot line that carries the ref. Null if it has no usable name.
  // Named elements first (describe); otherwise an attribute selector read from the live element.
  async stableLocator(ref: string): Promise<StableLocator | null> {
    const named = this.describe(ref);
    if (named || !this.active) return named; // no session yet: the action itself will report why it failed
    // tsx wraps named functions in a __name() helper that doesn't exist in the page; give the page a no-op one.
    await this.page().evaluate("globalThis.__name ??= (f) => f").catch(() => {});
    // A stale or invented ref matches nothing; don't wait Playwright's default 30 s for it (the action reports the error).
    return this.locator(ref).evaluate(cssLocatorFor, ATTRIBUTE_PREFERENCE, { timeout: 1_000 }).catch(() => null);
  }

  describe(ref: string): StableLocator | null {
    const lines = this.lastSnapshot.split("\n");
    const id = ref.replace(/^@/, "");
    const i = lines.findIndex((l) => l.includes(`[ref=${id}]`));
    const m = i >= 0 ? lines[i].match(SNAPSHOT_LINE) : null;
    if (!m || !m[2] || UNNAMEABLE_ROLES.has(m[1])) return null;
    const name = unescapeName(m[2]);
    const nth = lines.slice(0, i).filter((l) => {
      const x = l.match(SNAPSHOT_LINE);
      return x?.[1] === m[1] && !!x[2] && unescapeName(x[2]) === name;
    }).length;
    return { role: m[1], name, nth };
  }

  // Drains buffered errors so each step reports only what happened during it.
  async observe(shotsDir: string, step: number, timing: { duration_ms: number; settled: boolean } | null = null): Promise<Observation> {
    const errors = this.consoleErrors.splice(0);
    const failed = this.failedRequests.splice(0);
    const slow = this.slowRequests.splice(0);
    const t = { duration_ms: timing?.duration_ms ?? null, settled: timing?.settled ?? null };
    if (!this.active) return { url: null, status: null, screenshot: null, console_errors: errors, failed_requests: failed, slow_requests: slow, ...t };
    const page = this.page();
    const name = `${String(step).padStart(3, "0")}.png`;
    await page.screenshot({ path: join(shotsDir, name) }).catch(() => {});
    return {
      url: new URL(page.url()).pathname + new URL(page.url()).search,
      status: this.lastDocStatus,
      screenshot: `shots/${name}`,
      console_errors: errors,
      failed_requests: failed,
      slow_requests: slow,
      ...t,
    };
  }
}

// Attributes worth anchoring on, best first; any other data-* attribute comes after these.
const ATTRIBUTE_PREFERENCE = ["data-testid", "data-test", "data-test-id", "id", "name", "data-fieldname", "aria-label", "placeholder", "title"];

// Runs in the page. Builds a selector from the element's (or its nearest ancestor's) most stable attribute, like
// Playwright's codegen does, then counts its position among visible matches. Generated-looking values are skipped.
function cssLocatorFor(el: Element, prefer: string[]): { css: string; text?: string; nth: number } | null {
  // Counters and hashes differ between sessions (e.g. awesomplete_list_49), so values with digit runs are skipped.
  // Also skipped: dashed names ending in a long random segment (ERPNext's unsaved rows: new-quotation-item-atfkrjwubo).
  const generated = (v: string) =>
    !v || v.length > 60 || /\d{2,}|[_-]\d+$|[0-9a-f]{8,}|^[0-9]/i.test(v) || /\s{2,}/.test(v) || /^(?:[a-z]+-){2,}[a-z]{8,}$/i.test(v);
  const anchorOf = (e: Element): string | null => {
    const names = [...prefer, ...e.getAttributeNames().filter((n) => n.startsWith("data-") && !prefer.includes(n))];
    for (const n of names) {
      const v = e.getAttribute(n);
      if (v === null || generated(v)) continue;
      const tag = e.tagName.toLowerCase();
      return n === "id" ? `${tag}#${CSS.escape(v)}` : `${tag}[${n}="${CSS.escape(v)}"]`;
    }
    return null;
  };
  const tag = el.tagName.toLowerCase();
  let css: string | null = null;
  let own = false; // anchored on the element itself, not an ancestor
  let e: Element | null = el;
  for (let depth = 0; e && depth < 5 && !css; depth++, e = e.parentElement) {
    const a = anchorOf(e);
    if (a) [css, own] = [e === el ? a : `${a} ${tag}`, e === el];
  }
  // Without an anchor on the element itself, its own short text says which one it is (e.g. an autocomplete option).
  const short = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const text = !own && short && short.length <= 50 ? short : undefined;
  css ??= tag;
  if (css === tag && !text) return null; // nothing stable to go on
  // Playwright's definition of visible: a non-empty box and not visibility:hidden.
  const visible = (x: Element) => {
    const r = x.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(x).visibility === "visible" && ((x as HTMLElement).checkVisibility?.() ?? true);
  };
  const matches = [...document.querySelectorAll(css)].filter(visible).filter((x) => !text || (x.textContent ?? "").replace(/\s+/g, " ").trim() === text);
  const nth = matches.indexOf(el);
  return nth < 0 ? null : { css, ...(text ? { text } : {}), nth };
}
