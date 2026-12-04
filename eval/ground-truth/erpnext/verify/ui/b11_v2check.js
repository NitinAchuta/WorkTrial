// B11 re-check: open SO list as user1, no filters touched; capture page errors and row count.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const { ctx, page, log } = await L.session(browser, "sales", "B11re");
  await page.goto(L.BASE + "/app/sales-order"); await L.waitIdle(page, 2500);
  const r = { url: page.url(), rows: await page.locator(".list-row-container").count(),
    onloadSrc: await page.evaluate(() => String(frappe.listview_settings["Sales Order"].onload).slice(0, 250)),
    pageerrors: log.pageerrors, consoleErrors: log.console.filter(c => c.type === "error" && !/socket/i.test(c.text)) };
  // Side-effect check: sidebar/list filter still usable (applied then removed, then saved settings cleared)
  await page.evaluate(() => cur_list.page.fields_dict.customer.set_value("Test Customer")); await L.waitIdle(page, 1500);
  r.filtered = { url: page.url(), rows: await page.locator(".list-row-container").count() };
  await page.evaluate(() => cur_list.filter_area.clear()); await L.waitIdle(page, 1500);
  await page.reload(); await L.waitIdle(page, 2000);
  r.urlAfterClear = page.url();
  await L.shot(page, "B11_recheck");
  L.save(log, "B11_recheck_log");
  console.log(JSON.stringify(r, null, 2));
  require("fs").writeFileSync(L.SHOTS + "/B11_recheck.json", JSON.stringify(r, null, 2));
  await ctx.close(); await browser.close();
})();
