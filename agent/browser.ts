import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { join } from "node:path";
import { ACCOUNTS, BASE_URL, type Role } from "./config.js";

const SNAPSHOT_CHAR_LIMIT = 15_000;

export type Observation = {
  url: string | null;
  status: number | null;
  screenshot: string | null;
  console_errors: string[];
  failed_requests: string[];
};

type Session = { context: BrowserContext; page: Page };

export type StableLocator = { role: string; name: string; nth: number };
const SNAPSHOT_LINE = /^\s*- (\w+)(?: "((?:[^"\\]|\\.)*)")?/;
const UNNAMEABLE_ROLES = new Set(["generic", "text", "group", "none", "paragraph"]);
const unescapeName = (s: string) => s.replace(/\\(.)/g, "$1");

// Owns the browser, one isolated context per role, and the event buffers that
// feed each trace step's observation.
export class BrowserSessions {
  private browser!: Browser;
  private sessions = new Map<Role, Session>();
  private active: Role | null = null;
  private consoleErrors: string[] = [];
  private failedRequests: string[] = [];
  private lastDocStatus: number | null = null;
  private lastSnapshot = "";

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
    return this.sessions.get(this.active)!.page;
  }

  // Fresh context per login, so every role starts from a clean session.
  async login(role: Role): Promise<string> {
    await this.sessions.get(role)?.context.close();
    const context = await this.browser.newContext({ viewport: { width: 1366, height: 860 } });
    const page = await context.newPage();
    this.watch(page);
    this.sessions.set(role, { context, page });
    this.active = role;

    const { user, password } = ACCOUNTS[role];
    await page.goto(`${BASE_URL}/login`);
    await page.getByRole("textbox", { name: "Email" }).fill(user);
    await page.getByRole("textbox", { name: "Password" }).fill(password);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15_000 });
    await this.settle();
    return `Logged in as ${role} (${user}).`;
  }

  switchTo(role: Role) {
    if (!this.sessions.has(role)) throw new Error(`No session for ${role}. Call login first.`);
    this.active = role;
  }

  private watch(page: Page) {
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

  // ERPNext is a single-page app that keeps loading after clicks; wait briefly for it to go quiet.
  async settle() {
    await this.page().waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  }

  async snapshot(): Promise<string> {
    const page = this.page();
    const snap = await page.ariaSnapshot({ mode: "ai" });
    this.lastSnapshot = snap; // full, untruncated: used to turn refs into stable locators
    const header = `URL: ${page.url()}\nTitle: ${await page.title()}\n`;
    return header + (snap.length > SNAPSHOT_CHAR_LIMIT ? snap.slice(0, SNAPSHOT_CHAR_LIMIT) + "\n... (truncated)" : snap);
  }

  locator(ref: string) {
    return this.page().locator(`aria-ref=${ref.replace(/^@/, "")}`);
  }

  // Refs (e42) only live until the next snapshot. For replays, describe the element the
  // way a user would find it again: ARIA role + accessible name (+ index among identical
  // matches), read from the snapshot line that carries the ref. Null if it has no usable name.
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
  async observe(shotsDir: string, step: number): Promise<Observation> {
    const errors = this.consoleErrors.splice(0);
    const failed = this.failedRequests.splice(0);
    if (!this.active) return { url: null, status: null, screenshot: null, console_errors: errors, failed_requests: failed };
    const page = this.page();
    const name = `${String(step).padStart(3, "0")}.png`;
    await page.screenshot({ path: join(shotsDir, name) }).catch(() => {});
    return {
      url: new URL(page.url()).pathname + new URL(page.url()).search,
      status: this.lastDocStatus,
      screenshot: `shots/${name}`,
      console_errors: errors,
      failed_requests: failed,
    };
  }
}
