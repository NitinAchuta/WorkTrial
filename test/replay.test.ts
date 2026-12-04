// Findings and replays: automatic evidence, duplicate check, replay exit codes 1 / 0 / 2, and the session fallback.
import { fullSteps } from "../agent/tools.js";
import { actionsFromTrace } from "../harness/rebuild-replays.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "node:http";
import { runReplay } from "../agent/replay.js";
import { html, refOf, startFakeApp } from "./fake-app.js";
import { toolDriver } from "./agent-harness.js";

let server: Server;
let mode: "bug" | "fixed" | "renamed" = "bug";
let d: Awaited<ReturnType<typeof toolDriver>>;

before(async () => {
  server = await startFakeApp({
    "/desk": () => html(`<a href="/order">New Order</a>`),
    "/order": () => {
      const total = mode === "fixed" ? "392.57" : "370.35";
      const save = mode === "renamed" ? "Store" : "Save";
      return html(`<label>Qty <input></label><button onclick="document.getElementById('t').textContent='Total: ${total}'; console.error('boom')">${save}</button><p id=t></p>`);
    },
  });
  d = await toolDriver("replay");
  let snap = await d.call("login", { role: "sales" }); // step 1
  snap = await d.call("click", { ref: refOf(snap, 'link "New Order"') }); // 2
  await d.call("click", { ref: "e999" }); // 3: failed detour
  snap = await d.call("snapshot"); // 4
  const page = snap; // full page from the snapshot step; refs stay valid while on this page
  await d.call("type", { ref: refOf(page, 'textbox "Qty"'), text: "3" }); // 5 (result is a diff)
  await d.call("click", { ref: refOf(page, 'button "Save"') }); // 6
  await d.call("report_finding", {
    phase: "review", title: "Order total omits 6% tax", severity: "major", category: "data", role: "sales",
    steps: ["Log in", "Open New Order", "Enter Qty 3", "Save"], expected: "Total 392.57", actual: "Total 370.35", confidence: 0.9,
    evidence_steps: [6], replay_steps: [2, 5, 6], check: { kind: "text_visible", text: "392.57" },
  }); // 7
});
after(async () => {
  await d.close();
  server.close();
});

const spec = () => JSON.parse(readFileSync(join(d.dir, "replays", "F-001.json"), "utf8"));

test("report_finding records the finding with evidence attached automatically", () => {
  const [f] = JSON.parse(readFileSync(join(d.dir, "findings.json"), "utf8"));
  assert.equal(f.id, "F-001");
  assert.deepEqual(f.account, { role: "sales", user: "user1@test.com" });
  assert.deepEqual(f.evidence.trace_steps, [6, 7]);
  assert.ok(f.evidence.console_errors.includes("boom"));
  assert.match(f.replay_script, /npm run replay -- .*replays\/F-001\.json/);
  assert.equal(d.rec.current!.outcome, "finding_opened");
});

test("a near-identical title is rejected as a duplicate", async () => {
  const out = await d.call("report_finding", {
    phase: "review", title: "Order TOTAL omits 6% tax!", severity: "major", category: "data", role: "sales",
    steps: ["x"], expected: "x", actual: "x", confidence: 0.5, check: { kind: "text_visible", text: "x" },
  });
  assert.match(out, /Not recorded: same title as F-001/);
});

test("replay uses stable locators and leaves out the failed detour", () => {
  const s = spec();
  assert.deepEqual(s.steps.map((a: any) => `${a.type} ${a.locator?.name ?? ""}`.trim()), ["click New Order", "type Qty", "click Save"]);
  assert.equal(s.fallback_steps.length, 3);
});

test("replay exits 1 while the defect is present, 0 once fixed, 2 when it can't run", async () => {
  mode = "bug";
  assert.equal((await runReplay(spec())).code, 1);
  mode = "fixed";
  assert.equal((await runReplay(spec())).code, 0);
  mode = "renamed";
  const broken = await runReplay(spec());
  assert.equal(broken.code, 2);
  assert.match(broken.detail, /step 3 \(click\) could not be replayed/);
  mode = "bug";
  assert.equal((await runReplay(spec(), { fallback: true })).code, 1);
});

test("a replay that ends on a different page than the defect's counts as broken, not as the defect", async () => {
  const s = spec();
  assert.equal(typeof s.expect_title, "string", "the page title is recorded with the finding");
  // E.g. a record created during the run no longer exists after a reset: the check would fail for the wrong reason.
  const r = await runReplay({ ...s, expect_title: "SAL-QTN-2026-00001 - Quotation" });
  assert.equal(r.code, 2);
  assert.match(r.detail, /not on "SAL-QTN-2026-00001 - Quotation" where the defect was seen/);
  assert.equal((await runReplay({ ...s, expect_title: `(3) ${s.expect_title}` })).code, 1, "notification counts are ignored");
  mode = "fixed";
  assert.equal((await runReplay({ ...s, expect_title: "Somewhere else" })).code, 0, "the title only matters when the check fails");
  mode = "bug";
});

test("full replays switch roles like the run did and end on the finding's role", async () => {
  const click = (name: string) => ({ type: "click" as const, locator: { role: "button", name, nth: 0 } });
  const actions = [
    { step: 1, role: "sales", ok: true, login: true, action: null },
    { step: 2, role: "sales", ok: true, login: false, action: click("A") },
    { step: 3, role: "stock", ok: true, login: true, action: null },
    { step: 4, role: "stock", ok: false, login: false, action: click("failed") },
    { step: 5, role: "sales", ok: true, login: false, action: click("B") },
    { step: 6, role: "stock", ok: true, login: false, action: null }, // no stable locator: left out
    { step: 9, role: "sales", ok: true, login: false, action: click("after the finding") },
  ];
  assert.deepEqual(fullSteps(actions, "stock", 8), [
    { type: "login", role: "sales" }, click("A"), { type: "login", role: "stock" }, { type: "switch_role", role: "sales" }, click("B"), { type: "switch_role", role: "stock" },
  ]);

  // The same list rebuilt from a trace: login/switch steps set the role, failed steps are kept but marked.
  const t = (step: number, type: string, target: string | null, extra: object = {}) => ({ step, outcome: "ok", action: { type, target, value: null, ...extra } }) as any;
  const fromTrace = actionsFromTrace([t(1, "login", "sales"), t(2, "click", "e1", { locator: { role: "button", name: "A", nth: 0 } }), t(3, "snapshot", null), t(4, "switch_role", "stock"), t(5, "navigate", "/desk")]);
  assert.deepEqual(fromTrace.map((a) => [a.step, a.role, a.login, a.action?.type ?? null]), [[1, "sales", true, null], [2, "sales", false, "click"], [5, "stock", false, "navigate"]]);

  // Run on the fake app: sales opens the order, stock logs in, back to sales to save (the defect shows).
  mode = "bug";
  const s = spec();
  const full = [{ type: "login", role: "sales" }, ...s.steps.slice(0, 2), { type: "login", role: "stock" }, { type: "switch_role", role: "sales" }, s.steps[2]];
  assert.equal((await runReplay({ ...s, full_steps: full }, { full: true })).code, 1);
  assert.equal((await runReplay({ ...s, full_steps: undefined }, { full: true })).code, 2, "no full history: broken, not passing");
});
