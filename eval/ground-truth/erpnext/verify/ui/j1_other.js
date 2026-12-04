// J1 UI path for Stock (draft DN only, never submitted) and Accounts (invoice + payment), plus B01 server-side check.
// Usage: SO=SAL-ORD-... CUST="UI Cust ..." node j1_other.js
const L = require("./lib");
const fs = require("fs");
const SO = process.env.SO, CUST = process.env.CUST;

async function openCreate(page, item) {
  await page.getByRole("button", { name: "Create", exact: true }).first().click();
  await page.waitForTimeout(600);
  const items = (await page.locator(".es-menu:visible .es-menu__item").allTextContents()).map(s => s.trim()).filter(Boolean);
  const it = page.getByRole("menuitem", { name: item, exact: true }).first();
  return { items, present: (await it.count()) > 0, click: () => it.click() };
}
async function submitViaUI(page) {
  await page.locator(".page-head:visible .primary-action:visible").first().click();
  const m = page.locator(".modal:visible").last(); await m.waitFor({ timeout: 10000 });
  const body = (await m.locator(".modal-body").innerText()).trim();
  await page.getByRole("button", { name: "Yes", exact: true }).last().click();
  await L.waitIdle(page, 3000);
  return body;
}
const snap = (page) => page.evaluate(() => ({ doctype: cur_frm.doctype, name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, status: cur_frm.doc.status,
  net: cur_frm.doc.net_total, tax: cur_frm.doc.total_taxes_and_charges, grand: cur_frm.doc.grand_total, outstanding: cur_frm.doc.outstanding_amount,
  primary: $(".page-head .primary-action:visible").text().trim() }));

(async () => {
  const browser = await L.launch();
  const out = { SO, CUST };

  // ---- Stock User: Create > Delivery Note, save draft, confirm Submit offered, then delete the draft
  {
    const { ctx, page, log } = await L.session(browser, "stock", "J1-stock");
    try {
      await page.goto(L.BASE + "/app/sales-order/" + SO); await L.waitIdle(page, 2000);
      const cr = await openCreate(page, "Delivery Note");
      out.stock = { soCreateMenu: cr.items };
      await cr.click(); await L.waitIdle(page, 2500);
      await page.evaluate(async () => {
        await cur_frm.set_value("set_warehouse", "Finished Goods - TC");
        for (const r of cur_frm.doc.items) await frappe.model.set_value(r.doctype, r.name, "warehouse", "Finished Goods - TC");
      });
      await L.waitIdle(page, 1500);
      await page.keyboard.press("Control+s"); await L.waitIdle(page, 3000);
      out.stock.dnDraft = await snap(page);
      await L.shot(page, "J1_stock_dn_draft");
      // NOT submitting (data verifier owns stock). Clean up the draft.
      out.stock.deleted = await L.api(page, "frappe.client.delete", { doctype: "Delivery Note", name: out.stock.dnDraft.name });
    } catch (e) { out.stock = { ...(out.stock || {}), error: String(e).slice(0, 500) }; await L.shot(page, "J1_stock_error"); }
    out.stock.pageerrors = log.pageerrors; out.stock.httpErrors = log.requests.filter(r => r.status >= 400 || r.failed);
    // B01 server side: create + submit a 1.00 Payment Entry as Stock User (no stock impact)
    out.B01_rest = await page.evaluate(async (cust) => {
      try {
        const d = (await frappe.call({ method: "frappe.client.insert", args: { doc: { doctype: "Payment Entry", payment_type: "Receive", company: "Test co",
          party_type: "Customer", party: cust, paid_from: "11210 - Accounts Receivable - TC", paid_to: "11111 - Cash on Hand - TC",
          paid_from_account_currency: "USD", paid_to_account_currency: "USD", paid_amount: 1, received_amount: 1, source_exchange_rate: 1, target_exchange_rate: 1,
          reference_no: "UIV-" + Date.now(), reference_date: frappe.datetime.get_today(), remarks: "ui verifier B01" } } })).message;
        const s = (await frappe.call({ method: "frappe.client.submit", args: { doc: d } })).message;
        return { name: s.name, docstatus: s.docstatus, owner: s.owner };
      } catch (e) { return { error: JSON.stringify(e).slice(0, 400) }; }
    }, CUST);
    L.save(log, "J1_stock_log");
    await ctx.close();
  }

  // ---- Accounts User: Create > Sales Invoice (save+submit), then Create > Payment (save+submit)
  {
    const { ctx, page, log } = await L.session(browser, "accounts", "J1-accounts");
    out.accounts = {};
    try {
      await page.goto(L.BASE + "/app/sales-order/" + SO); await L.waitIdle(page, 2000);
      const cr = await openCreate(page, "Sales Invoice");
      out.accounts.soCreateMenu = cr.items;
      await cr.click(); await L.waitIdle(page, 3000);
      await page.keyboard.press("Control+s"); await L.waitIdle(page, 3000);
      out.accounts.siSaved = await snap(page);
      out.accounts.siDialog = await submitViaUI(page);
      out.accounts.siSubmitted = await snap(page);
      await L.shot(page, "J1_accounts_si_submitted");
      const cr2 = await openCreate(page, "Payment");
      out.accounts.siCreateMenu = cr2.items;
      await cr2.click(); await L.waitIdle(page, 3000);
      await page.evaluate(async () => {
        if (!cur_frm.doc.reference_no) await cur_frm.set_value("reference_no", "UIV-" + Date.now());
        if (!cur_frm.doc.reference_date) await cur_frm.set_value("reference_date", frappe.datetime.get_today());
      });
      await page.keyboard.press("Control+s"); await L.waitIdle(page, 3000);
      out.accounts.peSaved = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, paid: cur_frm.doc.paid_amount }));
      out.accounts.peDialog = await submitViaUI(page);
      out.accounts.peSubmitted = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, paid: cur_frm.doc.paid_amount }));
      await L.shot(page, "J1_accounts_pe_submitted");
      const si = out.accounts.siSubmitted.name;
      out.accounts.siAfterPayment = (await L.api(page, "frappe.client.get_value", { doctype: "Sales Invoice", filters: si, fieldname: ["status", "outstanding_amount"] })).message;
    } catch (e) { out.accounts.error = String(e).slice(0, 500); await L.shot(page, "J1_accounts_error"); }
    out.accounts.pageerrors = log.pageerrors; out.accounts.httpErrors = log.requests.filter(r => r.status >= 400 || r.failed);
    L.save(log, "J1_accounts_log");
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 2));
  fs.writeFileSync(L.SHOTS + "/J1_other_result.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
