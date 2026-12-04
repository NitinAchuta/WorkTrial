# Seeded-defects verification: shared context

You are verifying SEEDED DEFECTS planted into a local ERPNext v16 site (http://localhost:8080) for a
black-box QA-agent work trial. The QA agent under test must never see this work, so:
- Write files ONLY inside `C:\My Files\Personal Projects\GatewayAI_WorkTrial\seeded-defects\` (scratch subfolder
  `verify\<your-role>\` for your scripts, screenshots, notes).
- NEVER write anything inside `C:\My Files\Personal Projects\GatewayAI_WorkTrial\WorkTrial\` (the agent repo).
  You may READ it and may use its installed Playwright via
  `NODE_PATH="C:\My Files\Personal Projects\GatewayAI_WorkTrial\WorkTrial\node_modules"`.
- Do NOT run `seed.py`, restore snapshots, restart containers, or change site config. The integrator does that.
  If the site looks broken (502s etc.), stop and report.
- Do NOT edit seed.py. Propose changes in your report instead (exact diff).
- Use unique names (include a random tag) for every record you create. Other verifiers work on the same site
  at the same time.

## Site
- ERPNext v16.61.0 in Docker (frappe_docker, compose file `C:\My Files\Personal Projects\ERPNext\frappe_docker\pwd.yml`,
  service `backend`, site `frontend`). Read-only inspection via
  `docker exec frappe_docker-backend-1 bash -c "..."` is fine (e.g., grep source, read-only python with
  `frappe.connect(site="frontend")` from `/home/frappe/frappe-bench/sites` using `../env/bin/python -`).
- Accounts: Administrator/admin (inspection only; never verify a bug as Administrator),
  user1@test.com / #User1234 (Sales User), user3@test.com / #User3234 (Stock User),
  user2@test.com / #User2234 (Accounts User).
- Company Test co (abbr TC, USD). Test Item: 10 units in Finished Goods - TC at the snapshot. Tax template US ST 6% - TC.

## Product brief (what the QA agent receives)
See `brief.md` in this folder. The rules/journeys there define what is a defect.

## Planting
`seed.py` (read it) defines every bug and the record(s) that plant it. Modes apply-v1/apply-v2/remove-all/status.
`verify_api.py` is a REST verification script for the data bugs (may need fixes).

Known pre-existing issues (NOT seeded, ignore): delivery from an empty warehouse shows a misleading "zero valuation rate" error; "Allocate Advances Automatically" off by
default; a credit note leaves the original invoice showing Unpaid.

## Bug list
v1 = B01-B07, B09-B15 (B08 dropped). v2 = v1 minus fixed B03, B07, B11, B12, plus new B16-B19, plus UI moves.

| ID | Versions | Expected repro |
|---|---|---|
| B01 | v1,v2 | Stock User can create+submit Payment Entry (typed URL /app/payment-entry/new) |
| B02 | v1,v2 | Sales User sees Create > Sales Invoice on submitted SO and can submit it |
| B03 | v1 | Invoice made from SO with >=3 units uses 6.5% tax (24.07 / 394.42 for J1) |
| B04 | v1,v2 | Delivering >=3 units drops stock by qty+1 (hidden Material Issue "Packaging adjustment") |
| B05 | v1,v2 | Return DN leaves SO per_delivered at 100% (row delivered_qty drops) |
| B06 | v1,v2 | J2: quotation shows Ordered (not Partially Ordered) after amended order of 1 of 3 |
| B07 | v1 | Test Item can be delivered up to 2x the ordered qty |
| B09 | v1,v2 | Double-click Save on new Customer creates two customers |
| B10 | v1,v2 | Quotation with Valid Till before date -> HTTP 500 |
| B11 | v1 | Sales Order list view logs TypeError in console |
| B12 | v1 | Stock workspace shortcut "Deliveries" -> Page not found |
| B13 | v1,v2 | Submit confirmation dialog reads "Permanently Cancel {name}?" |
| B14 | v1,v2 | Customer form: Customer Name label ~invisible (#e4e6e9), input has no accessible name |
| B15 | v1,v2 | Item form freezes ~6 s on load (item_stock_overview call) |
| B16 | v2 | Partial payment >=50% marks invoice Paid while outstanding > 0 |
| B17 | v2 | Accounts User can create+submit Material Request |
| B18 | v2 | Amended SO gets fresh number, amended_from empty |
| B19 | v2 | Sales Invoice items grid clips Amount column at <=1366px width |

v2 UI moves (NOT bugs): labels Sales Invoice outstanding_amount -> "Balance Due", Payment Entry paid_amount ->
"Amount Received", Quotation valid_till -> "Quote Expiry", Delivery Note set_warehouse -> "Ship From";
Sales Order delivery_date moved to new "Fulfilment" tab; Customer customer_group moved to the Settings tab.
