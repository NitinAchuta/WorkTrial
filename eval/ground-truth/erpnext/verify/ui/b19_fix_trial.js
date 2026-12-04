// B19: try alternative grid widths in this tab only (overrides the planted 128% via an injected style) and measure the Amount cell.
const L = require("./lib");
(async () => {
  const browser = await L.launch();
  const out = {};
  for (const [w, h] of [[1366, 768], [1280, 720]]) {
    const { ctx, page } = await L.session(browser, "accounts", "B19fix");
    await page.setViewportSize({ width: w, height: h });
    await page.goto(L.BASE + "/app/sales-invoice/" + process.env.SI); await L.waitIdle(page, 2000);
    for (const pct of ["140%", "150%"]) {
      out[`${w}-${pct}`] = await page.evaluate((pct) => {
        document.getElementById("trial-style")?.remove();
        const st = document.createElement("style"); st.id = "trial-style";
        st.textContent = `body[data-route^="Form/Sales Invoice"] [data-fieldname="items"] .form-grid { width: ${pct} !important; }`;
        document.head.appendChild(st);
        const g = [...document.querySelectorAll('.frappe-control[data-fieldname="items"]')].find(x => x.closest(".form-layout"));
        const cr = g.querySelector(".form-grid-container").getBoundingClientRect();
        return [...g.querySelectorAll('[data-fieldname="amount"]')].filter(c => c.closest(".grid-row, .grid-heading-row")).map(el => {
          const r = el.getBoundingClientRect(); const ov = Math.max(0, Math.min(r.right, cr.right) - Math.max(r.left, cr.left));
          return { text: el.textContent.trim(), visibleFrac: +(ov / r.width).toFixed(2) };
        });
      }, pct);
      const grid = page.locator('.form-layout .frappe-control[data-fieldname="items"]').first();
      await grid.scrollIntoViewIfNeeded();
      await grid.screenshot({ path: `${L.SHOTS}/B19_fix_${w}_${pct.replace("%", "pct")}.png` });
    }
    await ctx.close();
  }
  console.log(JSON.stringify(out));
  await browser.close();
})();
