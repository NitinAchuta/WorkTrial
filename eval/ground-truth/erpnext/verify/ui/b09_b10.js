// B09 (double-click Save on new Customer) and B10 (Quotation Valid Till < Date -> 500), as user1.
const L = require("./lib");
const fs = require("fs");

async function countCustomers(page, name) {
  return page.evaluate(async (n) => (await frappe.db.get_list("Customer", { filters: { customer_name: n }, fields: ["name", "creation"], limit: 50 })), name);
}

async function customerTrial(browser, mode, T) {
  const { ctx, page, log } = await L.session(browser, "sales", "B09-" + mode);
  const cname = `UI Dbl ${mode} ${T}`;
  await page.goto(L.BASE + "/app/customer/new"); await L.waitIdle(page, 1500);
  await page.locator('.frappe-control[data-fieldname="customer_name"] input').pressSequentially(cname, { delay: 20 });
  await page.waitForTimeout(500);
  // passive instrumentation: what the planted mousedown handler would see
  await page.evaluate(() => {
    window.__md = [];
    document.addEventListener("mousedown", (e) => { if (e.target.closest && e.target.closest(".primary-action"))
      window.__md.push({ t: Math.round(performance.now()), disabled: e.target.closest("button").disabled, is_new: cur_frm.is_new(), customer_name: cur_frm.doc.customer_name || null }); }, true);
  });
  const btn = page.locator(".page-head:visible .primary-action:visible").first();
  if (mode === "dblclick") await btn.dblclick();
  else if (mode === "two-clicks-300ms") { await btn.click(); await page.waitForTimeout(300); await btn.click({ force: true }).catch(e => log.secondClickErr = String(e).slice(0, 200)); }
  else if (mode === "two-clicks-1500ms") { await btn.click(); await page.waitForTimeout(1500); await btn.click({ force: true }).catch(() => {}); }
  else await btn.click();
  await L.waitIdle(page, 3000);
  const rows = await countCustomers(page, cname);
  const res = { mode, cname, mousedowns: await page.evaluate(() => window.__md).catch(() => null), url: page.url(), formName: await page.evaluate(() => cur_frm && cur_frm.doc.name), count: rows.length, rows,
    inserts: log.requests.filter(r => /frappe.client.insert|savedocs/.test(r.url)).map(r => `${r.method} ${r.url.replace(L.BASE, "")} ${r.status} ${r.ms}ms`),
    pageerrors: log.pageerrors, alerts: await page.locator(".alert-message, .desk-alert").allTextContents().catch(() => []) };
  await L.shot(page, `B09_${mode}`);
  L.save(log, `B09_log_${mode}`);
  await ctx.close();
  return res;
}

(async () => {
  const browser = await L.launch();
  const T = L.tag();
  const out = { tag: T, B09: [] };
  for (const mode of (process.env.MODES || "single,dblclick,two-clicks-300ms,two-clicks-1500ms").split(",")) out.B09.push(await customerTrial(browser, mode, T));

  // ---- B10
  if (!process.env.SKIP_B10) {
    const { ctx, page, log } = await L.session(browser, "sales", "B10");
    await page.goto(L.BASE + "/app/quotation/new"); await L.waitIdle(page, 1500);
    await page.evaluate(async () => {
      await cur_frm.set_value("quotation_to", "Customer");
      await cur_frm.set_value("party_name", "Test Customer");
    });
    await L.waitIdle(page, 1500);
    await page.evaluate(async () => {
      const row = (cur_frm.doc.items || [])[0] || cur_frm.add_child("items");
      await frappe.model.set_value(row.doctype, row.name, "item_code", "Test Item");
    });
    await L.waitIdle(page, 2000);
    await page.evaluate(async () => {
      const row = cur_frm.doc.items[0];
      await frappe.model.set_value(row.doctype, row.name, "qty", 1);
    });
    // Type Valid Till through the real date input: yesterday relative to transaction date
    const vt = await page.evaluate(() => frappe.datetime.str_to_user(frappe.datetime.add_days(cur_frm.doc.transaction_date, -1)));
    const inp = page.locator('.frappe-control[data-fieldname="valid_till"] input');
    await inp.click(); await inp.fill(vt); await page.keyboard.press("Escape"); await page.locator(".page-title, .form-layout").first().click({ position: { x: 5, y: 5 } }).catch(() => {});
    await page.waitForTimeout(800);
    const before = await page.evaluate(() => ({ date: cur_frm.doc.transaction_date, valid_till: cur_frm.doc.valid_till }));
    const respP = page.waitForResponse(r => /savedocs/.test(r.url()), { timeout: 20000 }).catch(() => null);
    await page.locator(".page-head:visible .primary-action:visible").first().click();
    const resp = await respP;
    await L.waitIdle(page, 2000);
    const modal = page.locator(".modal:visible").last();
    const ui = (await modal.count()) ? { title: (await modal.locator(".modal-title").textContent().catch(() => "")).trim(), body: (await modal.locator(".modal-body").innerText().catch(() => "")).trim().slice(0, 600) } : null;
    out.B10 = { before, typed: vt, status: resp && resp.status(), body: resp && (await resp.text().catch(() => "")).slice(0, 600), ui,
      stillNew: await page.evaluate(() => cur_frm.is_new()), pageerrors: log.pageerrors, console: log.console.filter(c => !/socket|WebSocket/.test(c.text)) };
    await L.shot(page, "B10_valid_till_save");
    L.save(log, "B10_log");
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 2));
  fs.writeFileSync(L.SHOTS + "/b09_b10_result.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
