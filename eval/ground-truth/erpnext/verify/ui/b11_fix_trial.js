// B11: try the proposed onload (fields_dict.status instead of delivery_status) in this tab only; also clears saved list filters.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const { ctx, page, log } = await L.session(browser, "sales", "B11fix");
  await page.goto(L.BASE + "/app/sales-order"); await L.waitIdle(page, 2000);
  await page.evaluate(() => cur_list.filter_area.clear()); await L.waitIdle(page, 1500);
  await page.evaluate(() => {
    const listview = cur_list;
    setTimeout(() => {
      const status = listview.page.fields_dict.status.get_value();
      listview.page.set_indicator(status);
    }, 300);
  });
  await page.waitForTimeout(1500);
  const r = { url: page.url(), rows: await page.locator(".list-row-container").count(), pageerrors: log.pageerrors };
  await page.reload(); await L.waitIdle(page, 1500);
  r.urlAfterReload = page.url();
  console.log(JSON.stringify(r, null, 2));
  await ctx.close(); await browser.close();
})();
