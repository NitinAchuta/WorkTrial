// B11 deeper: is the planted list script loaded, and what does it do? Also exercise filters + delivery_status filter.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const { ctx, page, log } = await L.session(browser, "sales", "B11probe");
  await page.goto(L.BASE + "/app/sales-order"); await L.waitIdle(page, 2000);
  const r = await page.evaluate(() => ({
    onloadSrc: String((frappe.listview_settings["Sales Order"] || {}).onload).slice(0, 300),
    indicator: $(cur_list.page.wrapper).find(".indicator-pill, .page-title .indicator-pill").text().trim(),
    pageIndicator: cur_list.page.indicator && cur_list.page.indicator.text(),
    ds: cur_list.page.fields_dict.delivery_status.get_value(),
  }));
  await page.evaluate(() => cur_list.page.fields_dict.delivery_status.set_value("Not Delivered"));
  await L.waitIdle(page, 1500);
  r.afterFilter = { url: page.url(), rows: await page.locator(".list-row-container").count() };
  await page.reload(); await L.waitIdle(page, 2000);
  r.afterReload = { pageIndicator: await page.evaluate(() => cur_list.page.indicator && cur_list.page.indicator.text()), rows: await page.locator(".list-row-container").count() };
  await L.shot(page, "B11_with_delivery_filter");
  r.pageerrors = log.pageerrors; r.console = log.console.filter(c => !/socket|WebSocket/i.test(c.text));
  console.log(JSON.stringify(r, null, 2));
  require("fs").writeFileSync(L.SHOTS + "/B11_probe.json", JSON.stringify(r, null, 2));
  await page.evaluate(() => cur_list.filter_area.clear()).catch(() => {});
  await ctx.close(); await browser.close();
})();
