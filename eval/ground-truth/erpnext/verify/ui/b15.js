// B15: Item form freeze. Polls #freeze overlay every 100ms from navigation.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const out = {};
  for (const who of ["sales", "stock"]) {
    const { ctx, page, log } = await L.session(browser, who, "B15");
    await page.addInitScript(() => {
      window.__fz = [];
      const t0 = performance.now();
      setInterval(() => {
        const f = document.querySelector("#freeze");
        window.__fz.push([Math.round(performance.now() - t0), f ? (f.classList.contains("in") ? "in" : "present") : "none",
          f ? (f.textContent || "").trim() : ""]);
      }, 100);
    });
    const t0 = Date.now();
    await page.goto(L.BASE + "/app/item/Test Item");
    await page.waitForFunction(() => window.cur_frm && cur_frm.doc && cur_frm.doc.name === 'Test Item' && cur_frm.layout, null, { timeout: 30000, polling: 50 });
    const tTitle = Date.now() - t0;
    await page.waitForSelector("#freeze.in", { timeout: 5000 }).catch(() => {});
    const shotFreeze = await L.shot(page, `B15_item_freeze_${who}`);
    // try clicking a tab while frozen
    const clickWhileFrozen = await page.locator(".form-tabs .nav-link").nth(1).click({ timeout: 1500 }).then(() => "clicked").catch(e => "blocked: " + String(e).split("\n")[0].slice(0, 150));
    await page.waitForSelector("#freeze", { state: "detached", timeout: 30000 }).catch(() => {});
    const tUsable = Date.now() - t0;
    const fz = await page.evaluate(() => window.__fz);
    const frozen = fz.filter(x => x[1] !== "none");
    out[who] = { url: page.url(), tTitleMs: tTitle, tUsableMs: tUsable,
      freezeFirstSeenMs: frozen[0] && frozen[0][0], freezeLastSeenMs: frozen.length ? frozen[frozen.length - 1][0] : null,
      freezeText: frozen[0] && frozen[0][2], clickWhileFrozen,
      item_stock_overview: log.requests.filter(r => /item_stock_overview/.test(r.url)), pageerrors: log.pageerrors, shotFreeze };
    await L.shot(page, `B15_item_after_${who}`);
    L.save(log, `B15_log_${who}`);
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 2));
  require("fs").writeFileSync(L.SHOTS + "/B15_result.json", JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
