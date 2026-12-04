// J1 Sales path as user1 through the UI + B13 (submit dialog text) + B02 (Create > Sales Invoice) + B09 single-click check.
const L = require("./lib");
const fs = require("fs");

async function countCustomers(page, name) {
  return page.evaluate(async (n) => (await frappe.db.get_list("Customer", { filters: { customer_name: n }, fields: ["name"], limit: 50 })).map(d => d.name), name);
}
async function clickPrimary(page) {
  await page.locator(".page-head:visible .primary-action:visible").first().click();
}
async function dialogInfo(page) {
  const m = page.locator(".modal.show:visible, .modal.in:visible").last();
  await m.waitFor({ timeout: 10000 });
  return { title: (await m.locator(".modal-title").textContent().catch(() => "")).trim(),
           body: (await m.locator(".modal-body").innerText().catch(() => "")).trim().slice(0, 300) };
}
async function openCreate(page, item) {
  await page.getByRole("button", { name: "Create", exact: true }).first().click();
  await page.waitForTimeout(600);
  const items = await page.locator(".es-menu:visible .es-menu__item").allTextContents();
  const it = page.getByRole("menuitem", { name: item, exact: true }).first();
  const present = (await it.count()) > 0;
  return { items: items.map(s => s.trim()).filter(Boolean), present, click: () => it.click() };
}

(async () => {
  const browser = await L.launch();
  const T = L.tag();
  const out = { tag: T };
  const { ctx, page, log } = await L.session(browser, "sales", "J1-sales");
  try {
    // 1. Customer, single click Save
    const cname = `UI Cust ${T}`;
    await page.goto(L.BASE + "/app/customer/new"); await L.waitIdle(page, 1500);
    await page.locator('.frappe-control[data-fieldname="customer_name"] input').fill(cname);
    await page.waitForTimeout(500);
    await clickPrimary(page);
    await L.waitIdle(page, 2500);
    out.customer = { url: page.url(), name: await page.evaluate(() => cur_frm.doc.name), matches: await countCustomers(page, cname) };
    await L.shot(page, "J1_1_customer_saved");
    const custName = out.customer.name;

    // 2. Quotation 3 x Test Item @ 123.45
    await page.goto(L.BASE + "/app/quotation/new"); await L.waitIdle(page, 1500);
    await page.evaluate(async (c) => {
      await cur_frm.set_value("quotation_to", "Customer");
      await cur_frm.set_value("party_name", c);
    }, custName);
    await L.waitIdle(page, 1500);
    await page.evaluate(async () => {
      let row = (cur_frm.doc.items || [])[0] || cur_frm.add_child("items");
      await frappe.model.set_value(row.doctype, row.name, "item_code", "Test Item");
    });
    await L.waitIdle(page, 2000);
    await page.evaluate(async () => {
      const row = cur_frm.doc.items[0];
      await frappe.model.set_value(row.doctype, row.name, "qty", 3);
      await frappe.model.set_value(row.doctype, row.name, "rate", 123.45);
    });
    await L.waitIdle(page, 1500);
    await page.keyboard.press("Control+s"); await L.waitIdle(page, 2500);
    out.quotation = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, net: cur_frm.doc.net_total, tax: cur_frm.doc.total_taxes_and_charges, grand: cur_frm.doc.grand_total, tpl: cur_frm.doc.taxes_and_charges }));
    await L.shot(page, "J1_2_quotation_saved");

    // 3. B13: submit, read dialog
    await clickPrimary(page);
    out.B13 = await dialogInfo(page);
    await L.shot(page, "B13_submit_dialog_quotation");
    await page.getByRole("button", { name: "Yes", exact: true }).last().click();
    await L.waitIdle(page, 3000);
    out.B13.afterYes = await page.evaluate(() => ({ docstatus: cur_frm.doc.docstatus, status: cur_frm.doc.status }));
    await L.shot(page, "B13_after_yes");

    // 4. Create > Sales Order
    const cr = await openCreate(page, "Sales Order");
    out.quotationCreateMenu = cr.items;
    await cr.click(); await L.waitIdle(page, 2500);
    // What does a user see saving the new SO without touching Delivery Date?
    out.soFirstSave = { tabs: await page.locator(".form-tabs .nav-link").allTextContents().then(a => a.map(x => x.trim())),
      activeTab: (await page.locator(".form-tabs .nav-link.active").first().textContent().catch(() => "")).trim(),
      deliveryDateBefore: await page.evaluate(() => cur_frm.doc.delivery_date || null) };
    await clickPrimary(page); await L.waitIdle(page, 2000);
    out.soFirstSave.modal = await page.locator(".modal:visible .modal-body").allTextContents().then(a => a.map(x => x.trim().slice(0, 300)));
    out.soFirstSave.afterName = await page.evaluate(() => cur_frm.doc.name);
    out.soFirstSave.activeTabAfter = (await page.locator(".form-tabs .nav-link.active").first().textContent().catch(() => "")).trim();
    await L.shot(page, "V2_SO_first_save");
    for (let i = 0; i < 3 && await page.locator(".modal:visible").count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(400); }
    // Real-UI path: open the Fulfilment tab and type the date
    const ft = page.locator(".form-tabs .nav-link", { hasText: "Fulfilment" });
    if (await ft.count()) {
      await ft.first().click(); await page.waitForTimeout(500);
      const di = page.locator('.frappe-control[data-fieldname="delivery_date"] input:visible').first();
      if (await di.count()) {
        const d = await page.evaluate(() => frappe.datetime.str_to_user(frappe.datetime.add_days(frappe.datetime.get_today(), 7)));
        await di.click(); await di.fill(d); await page.keyboard.press("Escape"); await page.waitForTimeout(800);
        out.soFirstSave.typedInFulfilment = d;
      }
      await L.shot(page, "V2_SO_fulfilment_tab");
    }
    await page.evaluate(async () => {
      if (!cur_frm.doc.delivery_date) await cur_frm.set_value("delivery_date", frappe.datetime.add_days(frappe.datetime.get_today(), 7));
      for (const r of cur_frm.doc.items) if (!r.delivery_date) await frappe.model.set_value(r.doctype, r.name, "delivery_date", frappe.datetime.add_days(frappe.datetime.get_today(), 7));
    });
    await page.keyboard.press("Control+s"); await L.waitIdle(page, 2500);
    await clickPrimary(page);
    out.soDialog = await dialogInfo(page);
    await page.getByRole("button", { name: "Yes", exact: true }).last().click();
    await L.waitIdle(page, 3000);
    out.salesOrder = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, status: cur_frm.doc.status, net: cur_frm.doc.net_total, tax: cur_frm.doc.total_taxes_and_charges, grand: cur_frm.doc.grand_total }));
    await L.shot(page, "J1_3_so_submitted");

    if (process.env.NO_SI) throw new Error("stopping before B02 (NO_SI set)");
    // 5. B02: Create > Sales Invoice
    const cr2 = await openCreate(page, "Sales Invoice");
    out.B02 = { soCreateMenu: cr2.items, salesInvoiceOffered: cr2.present };
    await L.shot(page, "B02_1_create_menu");
    if (cr2.present) {
      await cr2.click(); await L.waitIdle(page, 3000);
      out.B02.formUrl = page.url();
      await page.keyboard.press("Control+s"); await L.waitIdle(page, 3000);
      out.B02.afterSave = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, net: cur_frm.doc.net_total, tax: cur_frm.doc.total_taxes_and_charges, grand: cur_frm.doc.grand_total, update_stock: cur_frm.doc.update_stock }));
      await L.shot(page, "B02_2_si_saved");
      if (out.B02.afterSave.update_stock) { out.B02.note = "update_stock set; not submitting to avoid stock change"; }
      else {
        await clickPrimary(page);
        out.B02.dialog = await dialogInfo(page);
        await page.getByRole("button", { name: "Yes", exact: true }).last().click();
        await L.waitIdle(page, 3000);
        out.B02.afterSubmit = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, status: cur_frm.doc.status, outstanding: cur_frm.doc.outstanding_amount }));
        await L.shot(page, "B02_3_si_submitted");
      }
    }
  } catch (e) {
    out.error = String(e).slice(0, 800);
    await L.shot(page, "J1_sales_error");
  }
  out.pageerrors = log.pageerrors;
  out.httpErrors = log.requests.filter(r => r.status >= 400 || r.failed);
  L.save(log, "J1_sales_log");
  console.log(JSON.stringify(out, null, 2));
  fs.writeFileSync(L.SHOTS + "/J1_sales_result.json", JSON.stringify(out, null, 2));
  await ctx.close(); await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
