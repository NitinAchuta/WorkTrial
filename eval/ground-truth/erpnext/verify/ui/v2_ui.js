// v2: B19 (Sales Invoice grid clipping at several widths) + screenshots/label checks of the v2 UI moves.
// Usage: SI=ACC-SINV-... PE=ACC-PAY-... QTN=SAL-QTN-... SO=SAL-ORD-... CUST="UI Cust ..." node v2_ui.js
const L = require("./lib");
const fs = require("fs");
const E = process.env;

async function fieldInfo(page, fn) {
  return page.evaluate((fn) => {
    const w = [...document.querySelectorAll(`.frappe-control[data-fieldname="${fn}"]`)].find(x => x.closest(".form-layout"));
    if (!w) return null;
    const pane = w.closest(".tab-pane");
    const tabId = pane && pane.id;
    const tabLink = tabId && document.querySelector(`.form-tabs .nav-link[href="#${tabId}"], .form-tabs [aria-controls="${tabId}"]`);
    return { label: (w.querySelector(".control-label, label") || {}).textContent?.trim(), visible: !!w.getClientRects().length && w.offsetParent !== null,
      tab: tabLink ? tabLink.textContent.trim() : tabId, value: (w.querySelector(".control-value, input") || {}).value || (w.querySelector(".control-value") || {}).textContent?.trim() };
  }, fn);
}
async function clickTab(page, name) {
  const t = page.locator(".form-tabs .nav-link:visible", { hasText: name }).first();
  if (await t.count()) { await t.click(); await page.waitForTimeout(600); return true; }
  return false;
}

(async () => {
  const browser = await L.launch();
  const out = { B19: {}, moves: {} };

  // ---- B19 at three widths (Accounts User, submitted invoice) + a fresh draft from the same SO at 1366
  for (const [w, h] of [[1366, 768], [1280, 720], [1920, 1080]]) {
    const { ctx, page, log } = await L.session(browser, "accounts", `B19-${w}`);
    await page.setViewportSize({ width: w, height: h });
    await page.goto(L.BASE + "/app/sales-invoice/" + E.SI); await L.waitIdle(page, 2000);
    const grid = page.locator('.form-layout .frappe-control[data-fieldname="items"]').first();
    await grid.scrollIntoViewIfNeeded();
    const m = await page.evaluate(() => {
      const g = [...document.querySelectorAll('.frappe-control[data-fieldname="items"]')].find(x => x.closest(".form-layout"));
      const cont = g.querySelector(".form-grid-container"), fg = g.querySelector(".form-grid");
      const cr = cont.getBoundingClientRect();
      const cells = [...g.querySelectorAll('[data-fieldname="amount"]')].filter(c => c.closest(".grid-row, .grid-heading-row"));
      const vis = (el) => { const r = el.getBoundingClientRect(); const ov = Math.max(0, Math.min(r.right, cr.right) - Math.max(r.left, cr.left)); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), visibleFrac: r.width ? +(ov / r.width).toFixed(2) : 0, text: el.textContent.trim() }; };
      return { container: { left: Math.round(cr.left), right: Math.round(cr.right), overflow: getComputedStyle(cont).overflow }, gridWidth: Math.round(fg.getBoundingClientRect().width),
        styleTag: !!document.getElementById("si-grid-layout"), amountCells: cells.map(vis) };
    });
    m.ariaSnapshot = await grid.ariaSnapshot().catch(e => String(e));
    m.ariaHasAmount = /Amount/.test(m.ariaSnapshot) && /370\.35/.test(m.ariaSnapshot);
    m.playwrightIsVisible = await grid.locator('.grid-row [data-fieldname="amount"]').first().isVisible().catch(() => null);
    await grid.screenshot({ path: `${L.SHOTS}/B19_grid_${w}x${h}.png` });
    await L.shot(page, `B19_page_${w}x${h}`);
    // side check: open the row editor (pencil) to see Amount there
    if (w === 1366) {
      await page.locator('.form-layout .frappe-control[data-fieldname="items"] .grid-row .btn-open-row, .form-layout .frappe-control[data-fieldname="items"] .grid-row [data-name] .row-index').first().click().catch(() => {});
      await page.waitForTimeout(800);
      m.rowEditorAmount = await page.locator('.grid-row-open .frappe-control[data-fieldname="amount"]').first().innerText().catch(() => null);
      await L.shot(page, "B19_row_editor_1366");
    }
    m.pageerrors = log.pageerrors;
    out.B19[`${w}x${h}`] = m;
    // Balance Due label (UI move) on the same invoice
    if (w === 1366) { out.moves.si_outstanding = await fieldInfo(page, "outstanding_amount");
      await page.locator('.frappe-control[data-fieldname="outstanding_amount"]').first().scrollIntoViewIfNeeded().catch(() => {});
      await L.shot(page, "V2_move_SI_balance_due"); }
    await ctx.close();
  }

  // ---- Payment Entry label (Accounts)
  {
    const { ctx, page } = await L.session(browser, "accounts", "move-PE");
    await page.goto(L.BASE + "/app/payment-entry/" + E.PE); await L.waitIdle(page, 2000);
    out.moves.pe_paid_amount = await fieldInfo(page, "paid_amount");
    out.moves.pe_received_amount = await fieldInfo(page, "received_amount");
    await page.locator('.frappe-control[data-fieldname="paid_amount"]').first().scrollIntoViewIfNeeded().catch(() => {});
    await L.shot(page, "V2_move_PE_paid_amount");
    await ctx.close();
  }
  // ---- Sales: Quotation, Sales Order Fulfilment tab, Customer Settings tab
  {
    const { ctx, page, log } = await L.session(browser, "sales", "move-sales");
    await page.goto(L.BASE + "/app/quotation/" + E.QTN); await L.waitIdle(page, 2000);
    out.moves.qtn_valid_till = await fieldInfo(page, "valid_till");
    await L.shot(page, "V2_move_QTN_quote_expiry");
    await page.goto(L.BASE + "/app/sales-order/" + E.SO); await L.waitIdle(page, 2000);
    out.moves.so_tabs = (await page.locator(".form-tabs .nav-link:visible").allTextContents()).map(s => s.trim());
    out.moves.so_delivery_date_details = await fieldInfo(page, "delivery_date");
    await clickTab(page, "Fulfilment");
    out.moves.so_delivery_date = await fieldInfo(page, "delivery_date");
    out.moves.so_skip_delivery_note = await fieldInfo(page, "skip_delivery_note");
    out.moves.so_fulfilment_fields = await page.evaluate(() => [...document.querySelectorAll(".tab-pane.active .frappe-control[data-fieldname]")].filter(e => e.offsetParent).map(e => e.dataset.fieldname));
    await L.shot(page, "V2_move_SO_fulfilment_tab");
    await page.goto(L.BASE + "/app/customer/" + encodeURIComponent(E.CUST)); await L.waitIdle(page, 2000);
    out.moves.cust_tabs = (await page.locator(".form-tabs .nav-link:visible").allTextContents()).map(s => s.trim());
    await clickTab(page, "Settings");
    out.moves.cust_customer_group = await fieldInfo(page, "customer_group");
    await L.shot(page, "V2_move_Customer_settings_tab");
    out.moves.salesPageerrors = log.pageerrors;
    await ctx.close();
  }
  // ---- Stock: Delivery Note new form (not saved)
  {
    const { ctx, page, log } = await L.session(browser, "stock", "move-DN");
    await page.goto(L.BASE + "/app/delivery-note/new"); await L.waitIdle(page, 2000);
    out.moves.dn_set_warehouse = await fieldInfo(page, "set_warehouse");
    await page.locator('.frappe-control[data-fieldname="set_warehouse"]').first().scrollIntoViewIfNeeded().catch(() => {});
    await L.shot(page, "V2_move_DN_ship_from");
    out.moves.stockPageerrors = log.pageerrors;
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 2));
  fs.writeFileSync(L.SHOTS + "/v2_ui_result.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
