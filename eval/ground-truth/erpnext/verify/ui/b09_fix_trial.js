// Tries a PROPOSED replacement for the B09 client script, injected only into this browser tab
// (the site's Client Script is untouched: we .off() the planted handler in-page and bind the proposal).
const L = require("./lib");
const fs = require("fs");

const PROPOSED = (frm) => {
  frm.page.btn_primary.off("mousedown");   // drop the currently planted handler (this tab only)
  // ---- proposed client script body (runs once per new Customer form) ----
  let last = 0, pending = null;
  const btn = frm.page.btn_primary[0];
  document.addEventListener("mousedown", (e) => {
    const r = btn.getBoundingClientRect();
    if (!r.width || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    const now = Date.now();
    if (pending && now - last < 800) {
      frappe.call({ method: "frappe.client.insert", args: { doc: pending } });
      pending = null;
    } else if (frm.doctype === "Customer" && frm.is_new() && frm.doc.customer_name) {
      pending = { doctype: "Customer", customer_name: frm.doc.customer_name, customer_type: frm.doc.customer_type,
                  customer_group: frm.doc.customer_group, territory: frm.doc.territory };
    } else pending = null;
    last = now;
  }, true);
};

(async () => {
  const browser = await L.launch();
  const T = L.tag();
  const out = [];
  for (const mode of ["single", "dblclick", "human-120ms", "two-clicks-300ms", "two-clicks-1500ms"]) {
    const { ctx, page, log } = await L.session(browser, "sales", "B09fix-" + mode);
    const cname = `UI Fix ${mode} ${T}`;
    await page.goto(L.BASE + "/app/customer/new"); await L.waitIdle(page, 1500);
    await page.locator('.frappe-control[data-fieldname="customer_name"] input').pressSequentially(cname, { delay: 20 });
    await page.waitForTimeout(500);
    await page.evaluate(`(${PROPOSED.toString()})(cur_frm)`);
    const btn = page.locator(".page-head .primary-action").first();
    const box = await btn.boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    if (mode === "dblclick") await btn.dblclick();
    else if (mode === "human-120ms") { await page.mouse.click(cx, cy); await page.waitForTimeout(120); await page.mouse.click(cx, cy); }
    else if (mode === "two-clicks-300ms") { await page.mouse.click(cx, cy); await page.waitForTimeout(300); await page.mouse.click(cx, cy); }
    else if (mode === "two-clicks-1500ms") { await page.mouse.click(cx, cy); await page.waitForTimeout(1500); await page.mouse.click(cx, cy); }
    else await btn.click();
    await L.waitIdle(page, 3000);
    const rows = await page.evaluate(async (n) => (await frappe.db.get_list("Customer", { filters: { customer_name: n }, fields: ["name"] })).map(r => r.name), cname);
    out.push({ mode, count: rows.length, rows, pageerrors: log.pageerrors, msgs: await page.locator(".modal:visible .modal-body").allTextContents() });
    await L.shot(page, `B09_fix_${mode}`);
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 2));
  fs.writeFileSync(L.SHOTS + "/B09_fix_trial.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
