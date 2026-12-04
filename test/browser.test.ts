// Browser layer: login, stable locators from snapshot refs, and plain-language action errors.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Server } from "node:http";
import { BrowserSessions, compactSnapshot, findStable, lineDiff } from "../agent/browser.js";
import { explainActionError } from "../agent/tools.js";
import { html, refOf, startFakeApp } from "./fake-app.js";

let server: Server;
const browser = new BrowserSessions();

before(async () => {
  server = await startFakeApp({
    "/desk": () =>
      html(`<label>Customer <input></label><button onclick="window.hit=1">Save</button><button onclick="window.hit=2">Save</button>
        <div>plain div</div><a href="#x">Open "quoted" doc</a>`),
    // Like ERPNext: labels not linked to their inputs, so the fields have no accessible name.
    "/form": () =>
      html(`<div style="display:none"><input data-fieldname="qty"></div>
        <div data-fieldname="customer"><span>Customer</span><input></div>
        <div class="row"><span>Qty</span><input data-fieldname="qty" id="input-48213"></div>
        <div class="row"><span>Qty</span><input data-fieldname="qty"></div>
        <div onclick="window.hit='more'" style="cursor:pointer">More options</div>
        <div onclick="window.hit='draft'" style="cursor:pointer">
          Save
          <b>Draft</b></div>`),
  });
  await browser.start();
});
after(async () => {
  await browser.close();
  server.close();
});

test("logs in through the form and lands on the app", async () => {
  assert.match(await browser.login("sales"), /Logged in as sales/);
  assert.equal(new URL(browser.page().url()).pathname, "/desk");
});

test("turns refs into stable role + name locators, with an index for duplicates", async () => {
  const snap = await browser.snapshot();
  assert.deepEqual(browser.describe(refOf(snap, 'textbox "Customer"')), { role: "textbox", name: "Customer", nth: 0 });
  const saves = snap.split("\n").filter((l) => l.includes('button "Save"')).map((l) => l.match(/\[ref=([a-z0-9]+)\]/)![1]);
  assert.deepEqual(browser.describe(saves[1]), { role: "button", name: "Save", nth: 1 });
  assert.deepEqual(browser.describe(refOf(snap, 'link "Open')), { role: "link", name: 'Open "quoted" doc', nth: 0 });
  assert.equal(browser.describe(refOf(snap, "plain div")), null, "unnamed elements are not replayable");

  // The stable locator finds the same element the ref pointed at.
  await findStable(browser.page(), browser.describe(saves[1])!).click();
  assert.equal(await browser.page().evaluate(() => (window as any).hit), 2);
});

test("elements without an accessible name get a stable attribute locator instead", async () => {
  await browser.page().goto("http://localhost:8099/form");
  const snap = await browser.snapshot("full");
  const boxes = snap.split("\n").filter((l) => /- textbox \[ref=/.test(l)).map((l) => l.match(/\[ref=([a-z0-9]+)\]/)![1]);
  assert.equal(boxes.length, 3, "the hidden input is not in the snapshot");
  // Nearest ancestor's attribute; own attribute counted among visible matches only; generated ids skipped.
  assert.deepEqual(await browser.stableLocator(boxes[0]), { css: 'div[data-fieldname="customer"] input', nth: 0 });
  assert.deepEqual(await browser.stableLocator(boxes[1]), { css: 'input[data-fieldname="qty"]', nth: 0 });
  assert.deepEqual(await browser.stableLocator(boxes[2]), { css: 'input[data-fieldname="qty"]', nth: 1 });
  const more = await browser.stableLocator(refOf(snap, "More options"));
  assert.deepEqual(more, { css: "div", text: "More options", nth: 0 });

  // Each one finds the same element again.
  await findStable(browser.page(), (await browser.stableLocator(boxes[2]))!).fill("7");
  assert.equal(await browser.page().locator("input").nth(3).inputValue(), "7");
  await findStable(browser.page(), more!).click();
  assert.equal(await browser.page().evaluate(() => (window as any).hit), "more");

  // Text spread over lines and tags is recorded collapsed and still matches the raw text.
  const draft = (await browser.stableLocator(refOf(snap, "Save")))!;
  assert.deepEqual(draft, { css: "div", text: "Save Draft", nth: 0 });
  await findStable(browser.page(), draft).click();
  assert.equal(await browser.page().evaluate(() => (window as any).hit), "draft");

  // A ref that matches nothing gives up fast instead of waiting Playwright's 30 s default.
  const t0 = Date.now();
  assert.equal(await browser.stableLocator("e9999"), null);
  assert.ok(Date.now() - t0 < 5_000);
  await browser.page().goto("http://localhost:8099/desk");
});

test("compacts snapshots by dropping only bare wrappers and re-indenting their children", () => {
  const full = [
    "- generic [active] [ref=e1]:",
    "  - generic [ref=e2]:",
    "    - generic [ref=e3]:",
    '      - textbox "Customer" [ref=e4]',
    "      - generic [ref=e5]: Total 392.57",
    "    - generic [ref=e6] [cursor=pointer]",
    '  - button "Save" [ref=e7]',
  ].join("\n");
  assert.equal(
    compactSnapshot(full),
    ['- textbox "Customer" [ref=e4]', "- generic [ref=e5]: Total 392.57", "- generic [ref=e6] [cursor=pointer]", '- button "Save" [ref=e7]'].join("\n"),
  );
});

test("on the same page, actions get only the changed lines; a full page comes back regularly", async () => {
  await browser.page().goto("http://localhost:8099/desk");
  const full = await browser.snapshot("full");
  assert.match(full, /textbox "Customer"/);
  await browser.locator(refOf(full, 'textbox "Customer"')).fill("Acme");
  const d1 = await browser.snapshot("auto");
  assert.match(d1, /Changes on this page since the previous snapshot/);
  assert.match(d1, /^- textbox "Customer" \[ref=[a-z0-9]+\]$/m);
  assert.match(d1, /^\+ textbox "Customer" (\[active\] )?\[ref=[a-z0-9]+\]: Acme$/m);
  assert.ok(!d1.includes('button "Save"'), "unchanged lines are omitted");
  assert.match(await browser.snapshot("auto"), /No visible change on the page/);
  assert.match(await browser.snapshot("auto"), /button "Save"/, "after two diffs in a row the full page is sent again");
  assert.deepEqual(lineDiff(["a", "b", "b"], ["b", "c"]), { added: ["c"], removed: ["a", "b"] });
});

test("explains why an action failed instead of only 'Timeout exceeded'", async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent(`<button id=b>Delete</button><button id=h style="display:none">Hidden</button><button id=d disabled>Off</button>
    <div class="modal-backdrop" style="position:fixed;inset:0"></div>`);
  await p.ariaSnapshot({ mode: "ai" });
  const why = async (sel: string) => p.locator(sel).click({ timeout: 800 }).then(() => "clicked", explainActionError);
  assert.match(await why("#b"), /covered by another element.*Close it first/);
  assert.match(await why("#h"), /not visible/);
  assert.match(await why("#d"), /disabled/);
  assert.match(await why("aria-ref=e999"), /ref no longer exists.*fresh snapshot/);
  await b.close();
});
