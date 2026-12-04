// Shared helpers for UI verification. Run with NODE_PATH pointing at the agent repo's node_modules.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = "http://localhost:8080";
const SHOTS = path.join(__dirname, "shots");
const USERS = {
  sales: ["user1@test.com", "#User1234"],
  stock: ["user3@test.com", "#User3234"],
  accounts: ["user2@test.com", "#User2234"],
};
const tag = () => Math.random().toString(36).slice(2, 7).toUpperCase();

async function session(browser, who, label) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const log = { label, who, console: [], pageerrors: [], requests: [] };
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning")
      log.console.push({ type: m.type(), text: m.text().slice(0, 500) });
  });
  page.on("pageerror", (e) => log.pageerrors.push(String(e.stack || e).slice(0, 800)));
  const started = new Map();
  page.on("request", (r) => started.set(r, Date.now()));
  page.on("requestfinished", async (r) => {
    const u = r.url();
    if (!/\/api\/|\/app\//.test(u)) return;
    const resp = await r.response().catch(() => null);
    log.requests.push({ method: r.method(), url: u.slice(0, 300), status: resp && resp.status(),
      ms: Date.now() - (started.get(r) || Date.now()), at: new Date().toISOString() });
  });
  page.on("requestfailed", (r) => log.requests.push({ method: r.method(), url: r.url().slice(0, 300), failed: r.failure() && r.failure().errorText }));
  // Real login page
  await page.goto(BASE + "/login");
  const [usr, pwd] = USERS[who];
  await page.fill("#login_email", usr);
  await page.fill("#login_password", pwd);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  log.landing = page.url();
  await waitIdle(page);
  return { ctx, page, log };
}

async function waitIdle(page, ms = 800) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForFunction(() => window.frappe && frappe.boot && !(frappe.request && frappe.request.ajax_count > 0), null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

async function shot(page, name) {
  const p = path.join(SHOTS, name + ".png");
  await page.screenshot({ path: p, fullPage: false });
  return p;
}

function save(log, name) {
  const p = path.join(SHOTS, name + ".json");
  fs.writeFileSync(p, JSON.stringify(log, null, 2));
  return p;
}

// REST call made from inside the logged-in page (same cookies/CSRF as the user)
async function api(page, method, args) {
  return page.evaluate(async ([m, a]) => {
    try { const r = await frappe.call({ method: m, args: a }); return { ok: true, message: r.message }; }
    catch (e) { return { ok: false, err: String(e) }; }
  }, [method, args]);
}

async function launch() {
  return chromium.launch({ headless: true });
}

module.exports = { BASE, SHOTS, USERS, tag, session, waitIdle, shot, save, api, launch };
