// B19 confirm on the rebuilt site: user1 makes+submits an SO via REST, user2 makes a draft SI from it, then grid check at 3 widths.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const out = {};
  {
    const { ctx, page } = await L.session(browser, "sales", "b19-so");
    out.so = await page.evaluate(async () => {
      const today = frappe.datetime.get_today();
      const d = (await frappe.call({ method: "frappe.client.insert", args: { doc: { doctype: "Sales Order", customer: "Test Customer", company: "Test co",
        transaction_date: today, delivery_date: frappe.datetime.add_days(today, 7), taxes_and_charges: "US ST 6% - TC",
        items: [{ item_code: "Test Item", qty: 3, rate: 123.45, delivery_date: frappe.datetime.add_days(today, 7) }] } } })).message;
      const s = (await frappe.call({ method: "frappe.client.submit", args: { doc: d } })).message;
      return s.name;
    });
    await ctx.close();
  }
  {
    const { ctx, page } = await L.session(browser, "accounts", "b19-si");
    out.si = await page.evaluate(async (so) => {
      const m = (await frappe.call({ method: "erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice", args: { source_name: so } })).message;
      return (await frappe.call({ method: "frappe.client.insert", args: { doc: m } })).message.name;
    }, out.so);
    await ctx.close();
  }
  for (const [w, h] of [[1366, 768], [1280, 720], [1920, 1080]]) {
    const { ctx, page, log } = await L.session(browser, "accounts", "b19-" + w);
    await page.setViewportSize({ width: w, height: h });
    await page.goto(L.BASE + "/app/sales-invoice/" + out.si); await L.waitIdle(page, 2000);
    const grid = page.locator('.form-layout .frappe-control[data-fieldname="items"]').first();
    await grid.scrollIntoViewIfNeeded();
    out[`${w}x${h}`] = await page.evaluate(() => {
      const g = [...document.querySelectorAll('.frappe-control[data-fieldname="items"]')].find(x => x.closest(".form-layout"));
      const cont = g.querySelector(".form-grid-container"), cr = cont.getBoundingClientRect();
      const css = document.getElementById("si-grid-layout");
      return { overflow: getComputedStyle(cont).overflow, gridPct: Math.round(100 * g.querySelector(".form-grid").getBoundingClientRect().width / cr.width),
        plantedWidth: css && (css.textContent.match(/width:\s*([\d.]+%)/) || [])[1],
        amount: [...g.querySelectorAll('[data-fieldname="amount"]')].filter(c => c.closest(".grid-row, .grid-heading-row")).map(el => {
          const r = el.getBoundingClientRect(); const ov = Math.max(0, Math.min(r.right, cr.right) - Math.max(r.left, cr.left));
          return { text: el.textContent.trim(), visibleFrac: +(ov / r.width).toFixed(2) }; }) };
    });
    out[`${w}x${h}`].pageerrors = log.pageerrors;
    await grid.screenshot({ path: `${L.SHOTS}/B19_confirm_grid_${w}x${h}.png` });
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 1));
  require("fs").writeFileSync(L.SHOTS + "/B19_confirm.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
