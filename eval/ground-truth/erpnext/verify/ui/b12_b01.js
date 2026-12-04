// B12 (Stock workspace Deliveries shortcut) and B01 (Stock User Payment Entry), as user3.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const out = {};
  {
    const { ctx, page, log } = await L.session(browser, "stock", "B12");
    out.landing = log.landing;
    await L.shot(page, "B12_0_landing");
    // Find the Stock workspace via the sidebar
    out.sidebar = await page.locator("body").evaluate(() =>
      [...document.querySelectorAll(".body-sidebar a, .sidebar-item-container a, .standard-sidebar-item a")].map(a => (a.textContent.trim() + " -> " + a.getAttribute("href"))).slice(0, 60));
    await page.goto(L.BASE + "/app/stock");
    await L.waitIdle(page, 1500);
    out.stockUrl = page.url();
    await L.shot(page, "B12_1_stock_workspace");
    const sc = page.locator(".widget.shortcut-widget-box", { hasText: "Deliveries" });
    out.deliveriesCount = await sc.count();
    out.shortcuts = await page.locator(".shortcut-widget-box").allTextContents().then(a => a.map(s => s.trim().replace(/\s+/g, " ")));
    if (out.deliveriesCount) {
      await L.shot(page, "B12_1_stock_workspace");
      const popupP = page.context().waitForEvent("page", { timeout: 10000 }).catch(() => null);
      await sc.first().click();
      const popup = await popupP;
      out.openedNewTab = !!popup;
      const target = popup || page;
      let navStatus = null;
      target.on("response", r => { if (r.request().isNavigationRequest()) navStatus = navStatus || r.status(); });
      await L.waitIdle(target, 2500);
      out.afterClickUrl = target.url();
      out.afterClickNavStatus = navStatus;
      out.afterClickText = (await target.locator("body").innerText()).slice(0, 400);
      await L.shot(target, "B12_2_after_click");
      if (popup) await popup.close();
    }
    out.B12_pageerrors = log.pageerrors;
    L.save(log, "B12_log");

    // ---- B01 awesome bar search
    await page.goto(L.BASE + "/app");
    await L.waitIdle(page, 1000);
    const bar = page.locator("#navbar-search, input.search-bar, [placeholder*='Search']").first();
    out.searchVisible = await bar.isVisible().catch(() => false);
    if (!out.searchVisible) {
      await page.keyboard.press("Control+k").catch(() => {});
      await page.waitForTimeout(800);
    }
    const input = page.locator("#navbar-search:visible, input[placeholder*='Search']:visible, .search-dialog input:visible").first();
    await input.click().catch(() => {});
    await input.fill("Payment Entry").catch(e => out.searchErr = String(e).slice(0, 200));
    await page.waitForTimeout(1500);
    out.searchOptions = await page.locator(".awesomplete li:visible, [role='option']:visible, .search-result:visible").allTextContents().then(a => a.map(s => s.trim().replace(/\s+/g, " ")).slice(0, 15));
    await L.shot(page, "B01_0_search");
    await page.keyboard.press("Escape");
    await ctx.close();
  }
  {
    const s1 = await L.session(browser, "sales", "B01-cust");
    out.B01cust = (await L.api(s1.page, "frappe.client.insert", { doc: { doctype: "Customer", customer_name: "UI PE Cust " + L.tag(), customer_type: "Company" } })).message.name;
    await s1.ctx.close();
  }
  {
    const { ctx, page, log } = await L.session(browser, "stock", "B01");
    await page.goto(L.BASE + "/app/payment-entry/new");
    await L.waitIdle(page, 2000);
    out.B01 = { url: page.url(), isForm: await page.evaluate(() => !!(window.cur_frm && cur_frm.doctype === "Payment Entry")) };
    await L.shot(page, "B01_1_new_form");
    if (out.B01.isForm) {
      // Fill minimal fields through the form controls (Receive from Test Customer, 1 USD)
      out.B01.fill1 = await page.evaluate(async (cust) => {
        const errs = [];
        for (const [k, v] of [["payment_type", "Receive"], ["party_type", "Customer"], ["party", cust]]) {
          try { await cur_frm.set_value(k, v); } catch (e) { errs.push(k + ": " + JSON.stringify(e).slice(0, 200)); }
        }
        return errs;
      }, out.B01cust);
      await L.waitIdle(page, 2000);
      out.B01.fill2 = await page.evaluate(async () => { try {
        if (!cur_frm.doc.mode_of_payment) await cur_frm.set_value("mode_of_payment", "Cash");
        await cur_frm.set_value("paid_amount", 1);
        await cur_frm.set_value("reference_no", "UI-" + Date.now());
        await cur_frm.set_value("reference_date", frappe.datetime.get_today());
      } catch (e) { return JSON.stringify(e).slice(0, 300); } });
      await L.waitIdle(page, 1500);
      out.B01.preSaveModal = await page.locator(".modal:visible .modal-body").allTextContents();
      for (let i = 0; i < 3 && await page.locator(".modal:visible").count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(400); }
      await page.locator(".page-head:visible .primary-action:visible").first().click();
      await L.waitIdle(page, 2500);
      out.B01.afterSave = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, is_new: cur_frm.is_new(),
        primary: $(".page-actions .primary-action:visible").text().trim(), msg: $(".modal:visible .modal-body").text().trim().slice(0, 300),
        paid_to: cur_frm.doc.paid_to, paid_from: cur_frm.doc.paid_from }));
      await L.shot(page, "B01_2_after_save");
      // Submit through the UI (Payment Entry posts GL only, no stock)
      if (!out.B01.afterSave.is_new) {
        await page.locator(".page-head:visible .primary-action:visible").first().click();
        const m = page.locator(".modal:visible").last(); await m.waitFor({ timeout: 10000 });
        out.B01.submitDialog = (await m.locator(".modal-body").innerText()).trim();
        await page.getByRole("button", { name: "Yes", exact: true }).last().click();
        await L.waitIdle(page, 3000);
        out.B01.afterSubmit = await page.evaluate(() => ({ name: cur_frm.doc.name, docstatus: cur_frm.doc.docstatus, status: cur_frm.doc.status, paid: cur_frm.doc.paid_amount, owner: cur_frm.doc.owner,
          msg: $(".modal:visible .modal-body").text().trim().slice(0, 300) }));
        await L.shot(page, "B01_3_after_submit");
      }
    }
    out.B01.pageerrors = log.pageerrors;
    out.B01.errors = log.requests.filter(r => r.status >= 400);
    L.save(log, "B01_log");
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 2));
  require("fs").writeFileSync(L.SHOTS + "/b12_b01_result.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
