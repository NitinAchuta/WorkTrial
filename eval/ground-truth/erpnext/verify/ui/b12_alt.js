// B12 alternative-URL probe: what does a Stock User see for candidate broken URLs?
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const { ctx, page } = await L.session(browser, "stock", "B12alt");
  for (const u of ["/app/delivery-notes", "/desk/delivery-notes", "/delivery-notes", "/app/delivery-note/view/deliveries"]) {
    let st = null;
    const h = r => { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) st = st || r.status(); };
    page.on("response", h);
    await page.goto(L.BASE + u); await L.waitIdle(page, 1500);
    page.off("response", h);
    console.log(u, "->", page.url(), st, JSON.stringify((await page.locator("body").innerText()).slice(0, 160)));
    await L.shot(page, "B12_alt_" + u.replace(/\W+/g, "_"));
  }
  await ctx.close(); await browser.close();
})();
