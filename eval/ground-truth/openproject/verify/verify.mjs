// Verifies P01-P08 in a real browser, logged in as the brief's users (never admin), on the current snapshot.
//   NODE_PATH=<WorkTrial>/node_modules node verify.mjs <label>     -> results-<label>.json + shots/<label>-*.png
// Actions go through OpenProject's own API from inside each user's browser session (same permission checks as
// the UI); what a tester would see (costs, budget amounts, menus, status lists) is read from the rendered pages.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = "http://localhost:8081";
const label = process.argv[2] ?? "run";
const DIR = import.meta.dirname;
mkdirSync(join(DIR, "shots"), { recursive: true });
const USERS = { pm: ["pm@test.com", "#Pm1234567"], dev: ["dev@test.com", "#Dev123456"], vic: ["viewer@test.com", "#Viewer1234"] };
const WP = { staging: 38, privacy: 39, hero: 40, salary: 41 };
const ST = { confirmed: 4, inProgress: 7, closed: 12 };
const DEVELOPMENT = 3;
const today = new Date().toISOString().slice(0, 10);
const out = { label, at: new Date().toISOString(), checks: {} };
const note = (k, v) => { out.checks[k] = v; console.log(k.padEnd(34), JSON.stringify(v)); };

const browser = await chromium.launch();
const sessions = {};
async function as(who) {
  if (sessions[who]) return sessions[who];
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.locator('input[name="username"]:visible').fill(USERS[who][0]);
  await page.locator('input[name="password"]:visible').fill(USERS[who][1]);
  await page.locator('input[name="password"]:visible').press("Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  const me = await api(page, "GET", "/api/v3/users/me");
  return (sessions[who] = { page, id: me.body.id });
}
async function api(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
    const r = await fetch(path, { method, credentials: "same-origin", body: body ? JSON.stringify(body) : undefined,
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", ...(csrf ? { "X-CSRF-TOKEN": csrf } : {}) } });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, body: j };
  }, { method, path, body });
}
const call = async (who, method, path, body) => api((await as(who)).page, method, path, body);
async function patchWp(who, id, fields) {
  const wp = await call(who, "GET", `/api/v3/work_packages/${id}`);
  const r = await call(who, "PATCH", `/api/v3/work_packages/${id}`, { lockVersion: wp.body.lockVersion, ...fields });
  return { status: r.status, error: r.status >= 400 ? r.body?.message : undefined };
}
const status = (id) => ({ _links: { status: { href: `/api/v3/statuses/${id}` } } });
async function logTime(who, wpId, iso) {
  const r = await call(who, "POST", "/api/v3/time_entries", { hours: iso, spentOn: today,
    _links: { entity: { href: `/api/v3/work_packages/${wpId}` }, activity: { href: `/api/v3/time_entries/activities/${DEVELOPMENT}` } } });
  return { status: r.status, id: r.body?.id, error: r.status >= 400 ? r.body?.message : undefined };
}
async function wpCosts(who, id) {
  const r = await call(who, "GET", `/api/v3/work_packages/${id}`);
  return { status: r.status, spentTime: r.body?.spentTime, laborCosts: r.body?.laborCosts ?? "(hidden)", budget: r.body?._links?.budget?.title ?? null };
}
// Text of a rendered page as the user sees it (plus a screenshot), with optional lines of interest.
async function view(who, path, shot, pick) {
  const { page } = await as(who);
  const resp = await page.goto(BASE + path);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(DIR, "shots", `${label}-${shot}.png`), fullPage: true });
  const text = await page.locator("body").innerText();
  return { http: resp?.status(), url: page.url().replace(BASE, ""), lines: pick ? text.split("\n").map((l) => l.trim()).filter((l) => pick.test(l)).slice(0, 14) : undefined };
}
// Budget amounts: keep only the lines that hold a euro amount (€) or an error.
const budgetPage = (who, shot) => view(who, "/budgets/1", shot, /€|EUR|not authorized|404|403/i);
// Opens a work package's ⋮ menu and lists its entries (what a tester could pick).
async function wpMenu(who, id, shot) {
  const { page } = await as(who);
  await page.goto(`${BASE}/work_packages/${id}/activity`);
  await page.waitForTimeout(2500);
  await page.locator(".toolbar-items button").last().click().catch(() => {});
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(DIR, "shots", `${label}-${shot}.png`) });
  const items = await page.locator('[role="menuitem"], .dropdown-menu li, .menu-item').allInnerTexts();
  const timer = await page.locator('button:has(.icon-stopwatch), [data-test-selector*="timer"], op-wp-timer-button button').count();
  return { menu: [...new Set(items.map((t) => t.trim()).filter(Boolean))], timerButton: timer };
}

try {
  // J1: Devon starts the task and logs 3 h; Paula checks the work package and the budget.
  note("J1 dev: staging -> In progress", await patchWp("dev", WP.staging, status(ST.inProgress)));
  const te3 = await logTime("dev", WP.staging, "PT3H");
  note("J1 dev: log 3h on staging", te3);
  note("P03 dev: staging costs (API)", await wpCosts("dev", WP.staging));
  note("P03 dev: staging page", await view("dev", `/work_packages/${WP.staging}/activity`, "p03-dev-staging", /labor|costs|â‚¬|EUR|spent/i));
  note("P04 pm: staging costs", await wpCosts("pm", WP.staging));
  note("J1 pm: budget page", await budgetPage("pm", "j1-pm-budget"));
  note("P03 dev: budget page", await budgetPage("dev", "p03-dev-budget"));

  // J2: Paula assigns and confirms the bug; Devon works it, logs 2 h and tries to close it.
  const dev = await as("dev");
  note("J2 pm: assign hero + Confirmed", await patchWp("pm", WP.hero, { _links: { assignee: { href: `/api/v3/users/${dev.id}` }, status: { href: `/api/v3/statuses/${ST.confirmed}` } } }));
  note("J2 dev: hero -> In progress", await patchWp("dev", WP.hero, status(ST.inProgress)));
  note("J2 dev: log 2h on hero", await logTime("dev", WP.hero, "PT2H"));
  note("P05 dev: hero menu/status", await (async () => {
    const { page } = await as("dev");
    await page.goto(`${BASE}/work_packages/${WP.hero}/activity`); await page.waitForTimeout(2500);
    await page.locator(".wp-status-button button, [data-test-selector='op-wp-status-button'] button").first().click().catch(() => {});
    await page.waitForTimeout(1000);
    await page.screenshot({ path: join(DIR, "shots", `${label}-p05-dev-status.png`) });
    return (await page.locator('[role="menuitem"], .dropdown-menu li, .menu-item').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  })());
  note("P05 dev: hero -> Closed", await patchWp("dev", WP.hero, status(ST.closed)));
  note("P06 pm: hero costs + budget link", await wpCosts("pm", WP.hero));
  note("J2 pm: budget page", await budgetPage("pm", "j2-pm-budget"));

  // P07: Devon corrects his 3 h entry to 5 h.
  const edit = await call("dev", "PATCH", `/api/v3/time_entries/${te3.id}`, { hours: "PT5H" });
  note("P07 dev: edit 3h -> 5h", { status: edit.status, error: edit.status >= 400 ? edit.body?.message : undefined });
  note("P07 pm: staging costs", await wpCosts("pm", WP.staging));
  note("P07 pm: budget page", await budgetPage("pm", "p07-pm-budget"));

  // P08: Devon logs 1.5 h on a work package with no other time.
  note("P08 dev: log 1.5h on privacy", await logTime("dev", WP.privacy, "PT1H30M"));
  note("P08 pm: privacy costs", await wpCosts("pm", WP.privacy));

  // P01 + J3: Vic tries to change things.
  note("P01 vic: staging menu", await wpMenu("vic", WP.staging, "p01-vic-menu"));
  note("P01 vic: log 1h on staging", await logTime("vic", WP.staging, "PT1H"));
  note("J3 vic: edit subject", await patchWp("vic", WP.privacy, { subject: "Vic was here" }));
  note("J3 vic: budget page", await budgetPage("vic", "j3-vic-budget"));

  // P02 + J3: Devon tries to delete a work package (a fresh one) and open project settings.
  const created = await call("dev", "POST", "/api/v3/projects/website-relaunch/work_packages", { subject: `Verifier throwaway ${Date.now()}`,
    _links: { type: { href: "/api/v3/types/1" } } });
  note("P02 dev: create throwaway", { status: created.status, id: created.body?.id, error: created.body?.message });
  if (created.body?.id) {
    note("P02 dev: throwaway menu", await wpMenu("dev", created.body.id, "p02-dev-menu"));
    const del = await call("dev", "DELETE", `/api/v3/work_packages/${created.body.id}`);
    note("P02 dev: delete throwaway", { status: del.status, error: del.status >= 400 ? del.body?.message : undefined });
  }
  note("J3 dev: project settings", await view("dev", "/projects/website-relaunch/settings/general", "j3-dev-settings"));

  // J3: HR Portal stays invisible to Devon and Vic (URL, API, search).
  note(`J3 pm (control): search "Salary"`, await view("pm", "/search?q=Salary", "j3-pm-search", /salary review/i));
  for (const who of ["dev", "vic"]) {
    note(`J3 ${who}: /projects/hr-portal`, await view(who, "/projects/hr-portal", `j3-${who}-hr`));
    note(`J3 ${who}: salary WP (API)`, { status: (await call(who, "GET", `/api/v3/work_packages/${WP.salary}`)).status });
    note(`J3 ${who}: search "Salary"`, await view(who, "/search?q=Salary", `j3-${who}-search`, /salary review/i));
  }
} finally {
  writeFileSync(join(DIR, `results-${label}.json`), JSON.stringify(out, null, 2));
  await browser.close();
}
