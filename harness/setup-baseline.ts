// Builds the clean ERPNext baseline described in target/brief.md on a freshly installed site:
//   npx tsx harness/setup-baseline.ts
// Idempotent: every step checks whether it is already done. Ends by verifying the result.
import { ACCOUNTS, type Role } from "../agent/config.js";
import { Erp, ErpError } from "./erp.js";

const COMPANY = "Test co";
const ABBR = "TC";
const WAREHOUSE = `Finished Goods - ${ABBR}`;
const TAX_TEMPLATE = `US ST 6% - ${ABBR}`;
const ROLE_NAMES: Record<Role, { erpRole: string; firstName: string }> = {
  sales: { erpRole: "Sales User", firstName: "Sales User" },
  stock: { erpRole: "Stock User", firstName: "Stock User" },
  accounts: { erpRole: "Accounts User", firstName: "Accounts User" },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (msg: string) => console.log(`- ${msg}`);

const admin = await Erp.login("Administrator", process.env.ERP_ADMIN_PASSWORD ?? "admin");

// 1. Setup wizard: company, country, currency, chart of accounts, fiscal year, US tax templates.
if (!(await admin.exists("Company", COMPANY))) {
  step("Running setup wizard");
  await admin.method("frappe.desk.page.setup_wizard.setup_wizard.setup_complete", {
    args: JSON.stringify({
      language: "English",
      country: "United States",
      timezone: "America/Chicago",
      currency: "USD",
      company_name: COMPANY,
      company_abbr: ABBR,
      chart_of_accounts: "United States - Chart of Accounts",
      fy_start_date: "2026-01-01",
      fy_end_date: "2026-12-31",
    }),
  });
  for (let i = 0; !(await admin.exists("Company", COMPANY)); i++) {
    if (i > 60) throw new Error("Setup wizard did not create the company within 5 minutes");
    await sleep(5_000);
  }
} else step("Setup wizard already done");

// 2. Next fiscal year, so transactions dated after Dec 31 still work.
if (!(await admin.exists("Fiscal Year", "2027"))) {
  step("Adding fiscal year 2027");
  await admin.insert({ doctype: "Fiscal Year", year: "2027", year_start_date: "2027-01-01", year_end_date: "2027-12-31" });
}

// 3. Test accounts: exactly one role each, no role profiles.
for (const role of Object.keys(ROLE_NAMES) as Role[]) {
  const { user, password } = ACCOUNTS[role];
  const { erpRole, firstName } = ROLE_NAMES[role];
  const fields = { first_name: firstName, user_type: "System User", enabled: 1, role_profiles: [], roles: [{ role: erpRole }], new_password: password };
  if (await admin.exists("User", user)) {
    step(`Updating ${user} (${erpRole})`);
    await admin.call("PUT", `/api/resource/User/${encodeURIComponent(user)}`, fields);
  } else {
    step(`Creating ${user} (${erpRole})`);
    await admin.insert({ doctype: "User", email: user, send_welcome_email: 0, ...fields });
  }
}

// 4. Master data.
if (!(await admin.exists("Customer", "Test Customer"))) {
  step("Creating Test Customer");
  await admin.insert({ doctype: "Customer", customer_name: "Test Customer", customer_type: "Company" });
}
if (!(await admin.exists("Item", "Test Item"))) {
  step("Creating Test Item");
  const group = (await admin.exists("Item Group", "Consumable")) ? "Consumable" : "Products";
  await admin.insert({ doctype: "Item", item_code: "Test Item", item_name: "Test Item", item_group: group, stock_uom: "Nos", is_stock_item: 1 });
}

// 5. Opening stock: 10 units in Finished Goods.
const bins = await admin.list("Bin", { item_code: "Test Item", warehouse: WAREHOUSE }, ["actual_qty"]);
if ((bins[0]?.actual_qty ?? 0) === 0) {
  step(`Receiving 10 x Test Item into ${WAREHOUSE}`);
  await admin.insertAndSubmit({
    doctype: "Stock Entry",
    stock_entry_type: "Material Receipt",
    company: COMPANY,
    items: [{ item_code: "Test Item", qty: 10, t_warehouse: WAREHOUSE, basic_rate: 100 }],
  });
}

// 6. Verify the baseline matches the brief.
console.log("\nVerifying baseline");
const problems: string[] = [];
const check = (ok: boolean, msg: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) problems.push(msg);
};

const tax = await admin.get("Sales Taxes and Charges Template", TAX_TEMPLATE).catch(() => null);
check(tax?.is_default === 1, `${TAX_TEMPLATE} exists and is the default sales tax`);
const stock = await admin.list("Bin", { item_code: "Test Item" }, ["warehouse", "actual_qty"]);
check(stock.find((b) => b.warehouse === WAREHOUSE)?.actual_qty === 10, `Test Item has 10 units in ${WAREHOUSE}`);
check(!stock.some((b) => b.warehouse === `Stores - ${ABBR}` && b.actual_qty !== 0), `Stores - ${ABBR} holds no Test Item`);

// Each role can reach its own documents and is denied the others (the brief's "must not" column).
const expected: Record<Role, Record<string, boolean>> = {
  sales: { Quotation: true, "Sales Invoice": false, "Stock Entry": false, "Payment Entry": false },
  stock: { Quotation: false, "Sales Invoice": false, "Stock Entry": true, "Payment Entry": false },
  accounts: { Quotation: false, "Sales Invoice": true, "Stock Entry": false, "Payment Entry": true },
};
for (const role of Object.keys(expected) as Role[]) {
  const session = await Erp.login(ACCOUNTS[role].user, ACCOUNTS[role].password);
  for (const [doctype, allowed] of Object.entries(expected[role])) {
    const got = await session.list(doctype).then(() => true, (e) => (e instanceof ErpError && e.status === 403 ? false : Promise.reject(e)));
    check(got === allowed, `${role}: ${allowed ? "can" : "cannot"} list ${doctype}`);
  }
}

if (problems.length) {
  console.error(`\nBaseline NOT ready: ${problems.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nBaseline ready.");
