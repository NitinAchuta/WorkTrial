// Read-only: open Sales Order list as user1 and print console errors + page indicator.
const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext()).newPage();
  const errs = [];
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  await p.goto("http://localhost:8080/login");
  await p.getByRole("textbox", { name: "Email" }).fill("user1@test.com");
  await p.getByRole("textbox", { name: "Password" }).fill("#User1234");
  await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"));
  await p.goto("http://localhost:8080/app/sales-order");
  await p.waitForTimeout(4000);
  const hasField = await p.evaluate(() => JSON.stringify({keys: Object.keys(cur_list.page.fields_dict), onload: String(frappe.listview_settings["Sales Order"].onload).slice(0,200), ind: $(".indicator-pill:visible").map((i,e)=>e.outerHTML).get().join("|").slice(0,300)}));
  console.log("fields_dict.delivery_status present:", hasField);
  console.log(JSON.stringify(errs, null, 1));
  await b.close();
})();
