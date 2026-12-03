// Tester tools: double submit, reload, tabs, slow-page timing, and the one-time finish nudge.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { html, refOf, startFakeApp } from "./fake-app.js";
import { toolDriver } from "./agent-harness.js";

let server: Server;
let saves = 0;
let d: Awaited<ReturnType<typeof toolDriver>>;

before(async () => {
  server = await startFakeApp({
    "/desk": () => html(`<a href="/order">New Order</a>`),
    "/order": () =>
      html(`<label>Note <input></label>
        <button onclick="fetch('/api/save',{method:'POST'}).then(r=>r.text()).then(t=>document.getElementById('s').textContent='Saved '+t)">Save</button><p id=s></p>`),
    "/api/save": async () => {
      saves++;
      await new Promise((r) => setTimeout(r, 200));
      return String(saves);
    },
    "/report": () => html(`<p id=r>loading</p><script>fetch('/api/slow').then(()=>document.getElementById('r').textContent='ready')</script>`),
    "/api/slow": async () => {
      await new Promise((r) => setTimeout(r, 3_300));
      return "done";
    },
  });
  d = await toolDriver("tools");
  await d.call("login", { role: "sales" });
});
after(async () => {
  await d.close();
  server.close();
});

test("click with times: 2 really submits twice", async () => {
  let snap = await d.call("click", { ref: refOf(await d.browser.snapshot(), 'link "New Order"') });
  snap = await d.call("click", { ref: refOf(snap, 'button "Save"'), times: 2 });
  assert.match(snap, /Clicked 2 times/);
  assert.equal(saves, 2);
});

test("reload discards unsaved input", async () => {
  const snap = await d.call("type", { ref: refOf(await d.browser.snapshot(), 'textbox "Note"'), text: "unsaved text" });
  assert.ok(snap.includes("unsaved text"));
  const after = await d.call("reload");
  assert.match(after, /Reloaded \/order/);
  assert.match(after, /^- textbox "Note".*unsaved text$/m, "the diff shows the unsaved text was removed");
  assert.doesNotMatch(after, /^\+ .*unsaved text/m);
});

test("new_tab and switch_tab keep the same login and list the tabs", async () => {
  assert.match(await d.call("new_tab", { path: "/desk" }), /Opened tab 2 at \/desk[\s\S]*Tabs: 1 \/order, 2 \(current\) \/desk/);
  assert.match(await d.call("switch_tab", { tab: 1 }), /Switched to tab 1/);
  assert.match(await d.call("switch_tab", { tab: 3 }), /No tab 3/);
});

test("typed URLs may not reach the app's API, in navigate or a new tab", async () => {
  for (const [tool, path] of [["navigate", "/api/resource/Bin?fields=[\"actual_qty\"]"], ["new_tab", "/api/method/make_delivery_note"], ["navigate", "/API/v3/projects"]] as const) {
    assert.match(await d.call(tool, { path }), /API endpoints \(\/api\/\.\.\.\) are not allowed/);
    assert.equal(d.rec.current!.outcome, "action_error");
  }
  assert.match(await d.call("navigate", { path: "/apiary" }), /Navigated to \/apiary/, "only the /api/ path itself is blocked");
  // The app's own pages may still call its API in the background (the Save button above does).
});

test("slow pages and slow requests are reported and recorded", async () => {
  const out = await d.call("navigate", { path: "/report" });
  assert.match(out, /Took \d+\.\d s to finish loading/);
  assert.match(out, /Slow requests:\n- GET http:\/\/localhost:8099\/api\/slow took \d+ ms/);
  const o = d.rec.current!.observation;
  assert.ok(o.duration_ms! > 3_000 && o.settled === true && o.slow_requests.length === 1);
});

test("finish is nudged once when most of the budget is left, then accepted", async () => {
  const nudge = await d.call("finish", { summary: "done" });
  assert.match(nudge, /Not finished yet\. Continue testing what you have not covered/);
  assert.doesNotMatch(nudge, /\$|budget|cost/i, "the nudge must not mention money");
  assert.equal(d.gate.accepted, false);
  assert.equal(d.rec.current!.outcome, "finish_nudged");
  assert.match(await d.call("finish", { summary: "done" }), /Run finished/);
  assert.equal(d.gate.accepted, true);
});

test("finish is refused every time while journeys remain unattempted and time is left", async () => {
  const J = ["J1", "J2", "J3"];
  const cov = await toolDriver("finish-coverage", undefined, J);
  await cov.call("test_plan", { items: ["J1 as sales, stock, accounts", "J2 as sales"] });
  // An empty journey list (the escape seen in a real run) counts as nothing attempted.
  assert.match(await cov.call("finish", { summary: "done" }), /Not finished: J1, J2, J3 not attempted yet/);
  for (let n = 0; n < 3; n++) {
    const out = await cov.call("finish", { summary: "done", journeys: [{ id: "J1", status: "completed" }, { id: "J2", status: "blocked" }] });
    assert.match(out, /Not finished: J2, J3 not attempted yet .*Continue with J2\./, "blocked without a reason does not count");
    assert.match(out, /Your test plan was:\n- J1 as sales, stock, accounts/);
    assert.equal(cov.rec.current!.outcome, "finish_refused");
    assert.equal(cov.gate.accepted, false);
  }
  // "Blocked" must be the app stopping the agent, shown by a real step; harness reasons don't count.
  assert.match(
    await cov.call("finish", { summary: "done", journeys: [{ id: "J1", status: "completed" }, { id: "J2", status: "blocked", note: "page snapshots very large, used up my budget" }, { id: "J3", status: "completed" }] }),
    /J2: budget, time and page size are handled for you and are not blockers/,
  );
  assert.match(
    await cov.call("finish", { summary: "done", journeys: [{ id: "J1", status: "completed" }, { id: "J2", status: "blocked", note: "Cancel button missing" }, { id: "J3", status: "completed" }] }),
    /J2: blocked needs evidence_step/,
  );
  const okStep = (await cov.call("snapshot")).match(/\[step (\d+)\]/)![1]; // a step where nothing went wrong
  assert.match(
    await cov.call("finish", { summary: "done", journeys: [{ id: "J1", status: "completed" }, { id: "J2", status: "blocked", note: "Cancel button missing", evidence_step: Number(okStep) }, { id: "J3", status: "completed" }] }),
    new RegExp(`J2: step ${okStep} shows no error or refusal from the app`),
  );
  const errStep = (await cov.call("click", { ref: "e999" })).match(/\[step (\d+)\]/)![1]; // the app (here: a missing element) stopped it
  // Every journey accounted for: the usual single nudge applies, then finish is accepted.
  const all = [{ id: "J1", status: "completed" }, { id: "J2", status: "blocked", note: "Cancel button missing", evidence_step: Number(errStep) }, { id: "J3", status: "completed" }];
  assert.match(await cov.call("finish", { summary: "done", journeys: all }), /Not finished yet\./);
  assert.match(await cov.call("finish", { summary: "done", journeys: all }), /Run finished/);
  await cov.close();

  const low = await toolDriver("finish-coverage-low", { usd: 0.3, minutes: 3, budgetShare: 0.1, timeShare: 0.12 }, J);
  assert.match(await low.call("finish", { summary: "out of budget" }), /Run finished/, "low budget always allows finishing");
  await low.close();
});

test("finish is accepted at once when little budget is left", async () => {
  const low = await toolDriver("finish-low", { usd: 0.3, minutes: 3, budgetShare: 0.1, timeShare: 0.12 });
  assert.match(await low.call("finish", { summary: "done" }), /Run finished/);
  assert.equal(low.gate.accepted, true);
  await low.close();
});
