// B11 (SO list TypeError), B14 (Customer Name label/a11y), B15 (Item form freeze)
const L = require("./lib");

(async () => {
  const browser = await L.launch();
  const out = {};

  // ---- B11
  if (!process.env.SKIP_B11) {
    const { ctx, page, log } = await L.session(browser, "sales", "B11");
    await page.goto(L.BASE + "/app/sales-order");
    await L.waitIdle(page, 1500);
    const rows = await page.locator(".list-row-container").count();
    const hasFilter = await page.evaluate(() => {
      const lv = cur_list; const f = lv.page.fields_dict.delivery_status;
      return { hasField: !!f, keys: Object.keys(lv.page.fields_dict) };
    });
    // Try using a standard filter to check filters still work (side effect check)
    let filterWorks = null;
    try {
      await page.evaluate(() => cur_list.page.fields_dict.customer.set_value("Test Customer"));
      await L.waitIdle(page, 1500);
      filterWorks = { url: page.url(), rows: await page.locator(".list-row-container").count() };
      await page.evaluate(() => cur_list.page.fields_dict.customer.set_value(""));
      await L.waitIdle(page, 800);
    } catch (e) { filterWorks = String(e); }
    out.B11 = { rows, hasFilter, filterWorks, pageerrors: log.pageerrors, console: log.console };
    log.shot = await L.shot(page, "B11_so_list");
    L.save(log, "B11_log");
    await ctx.close();
  }

  // ---- B14
  {
    const { ctx, page, log } = await L.session(browser, "sales", "B14");
    await page.goto(L.BASE + "/app/customer/new");
    await L.waitIdle(page, 1500);
    out.B14 = await page.evaluate(() => {
      function lum(c) {
        const m = c.match(/[\d.]+/g).map(Number);
        const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]);
      }
      function bg(el) {
        while (el) { const c = getComputedStyle(el).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; el = el.parentElement; }
        return "rgb(255, 255, 255)";
      }
      function info(fn) {
        const w = document.querySelector(`.frappe-control[data-fieldname="${fn}"]`);
        if (!w) return null;
        const lab = w.querySelector(".control-label"); const inp = w.querySelector("input, select, textarea");
        const color = getComputedStyle(lab).color, back = bg(lab);
        const a = lum(color), b = lum(back);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const labelled = inp && inp.id && document.querySelector(`label[for="${inp.id}"]`);
        return { label: lab.textContent.trim(), color, inlineStyle: lab.getAttribute("style"), background: back,
          contrast: +ratio.toFixed(2), labelFor: lab.getAttribute("for"), inputId: inp && inp.id,
          ariaLabel: inp && inp.getAttribute("aria-label"), placeholder: inp && inp.getAttribute("placeholder"),
          labelAssociated: !!labelled, visible: !!w.offsetParent };
      }
      return { customer_name: info("customer_name"), customer_type: info("customer_type"),
        customer_group: info("customer_group"), territory: info("territory") };
    });
    // Accessible name via Playwright's accessibility tree
    out.B14.accName = await page.evaluate(() => {
      const inp = document.querySelector('.frappe-control[data-fieldname="customer_name"] input');
      return inp ? inp.outerHTML.slice(0, 400) : null;
    });
    out.B14.byLabel = await page.getByLabel("Customer Name", { exact: true }).count().catch(e => String(e));
    out.B14.byLabelGroup = await page.getByLabel("Customer Group", { exact: true }).count().catch(e => String(e));
    // axe-core is not installed in the repo; accessible-name check done via Playwright's getByLabel + aria snapshot.
    out.B14.ariaSnapshot = await page.locator('.frappe-control[data-fieldname="customer_name"]').ariaSnapshot().catch(e => String(e));
    out.B14.ariaSnapshotGroup = await page.locator('.frappe-control[data-fieldname="customer_group"]').ariaSnapshot().catch(e => String(e));
    out.B14.pageerrors = log.pageerrors;
    await page.locator('.frappe-control[data-fieldname="customer_name"]').scrollIntoViewIfNeeded();
    log.shot = await L.shot(page, "B14_customer_new");
    await page.locator('.frappe-control[data-fieldname="customer_name"]').screenshot({ path: L.SHOTS + "/B14_customer_name_field.png" });
    L.save(log, "B14_log");
    await ctx.close();
  }

  // ---- B15 (as Sales User and Stock User)
  for (const who of (process.env.SKIP_B15 ? [] : ["sales", "stock"])) {
    const { ctx, page, log } = await L.session(browser, who, "B15");
    const t0 = Date.now();
    await page.goto(L.BASE + "/app/item/Test Item");
    await page.waitForSelector('.frappe-control[data-fieldname="item_code"]', { timeout: 30000 }).catch(() => {});
    const tForm = Date.now() - t0;
    await page.waitForTimeout(500);
    const freezeVisible = await page.locator(".freeze-message-container, #freeze").first().isVisible().catch(() => false);
    const freezeText = await page.locator(".freeze-message").first().textContent().catch(() => null);
    await L.shot(page, `B15_item_freeze_${who}`);
    await page.waitForFunction(() => !document.body.classList.contains("freeze") && !document.querySelector("#freeze.in, .freeze:not(.hide)"), null, { timeout: 30000 }).catch(() => {});
    const tUsable = Date.now() - t0;
    await L.waitIdle(page, 300);
    const req = log.requests.filter(r => /item_stock_overview/.test(r.url));
    out["B15_" + who] = { tFormMs: tForm, tUsableMs: tUsable, freezeVisible, freezeText, item_stock_overview: req, pageerrors: log.pageerrors };
    await L.shot(page, `B15_item_after_${who}`);
    L.save(log, `B15_log_${who}`);
    await ctx.close();
  }

  console.log(JSON.stringify(out, null, 2));
  require("fs").writeFileSync(L.SHOTS + "/b11_b15_result.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
