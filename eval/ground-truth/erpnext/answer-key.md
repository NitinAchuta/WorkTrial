# Seeded defects: answer key

Target: ERPNext v16.61.0 (frappe_docker), site `frontend`, http://localhost:8080. Brief: `brief.md`.
Planted by `seed.py`. Snapshots: `v1` (13 bugs) and `v2` (13 bugs: 9 carried over, 4 new; B03/B07/B11/B12 fixed).
Every repro below was verified by a separate verifier, as the named test account, never as Administrator
(evidence under `verify\data\`, `verify\ui\shots\`, `verify\audit\`). All amounts are in USD.

Accounts: Sales = user1@test.com / #User1234, Stock = user3@test.com / #User3234,
Accounts = user2@test.com / #User2234. "Fresh login" = log out, log in at /login as that account.
Note: v16 redirects `/app/...` to `/desk/...`; both work when typed.

| ID | v1 | v2 | Title | Category | Severity | Brief anchor |
|---|---|---|---|---|---|---|
| B01 | x | x | Stock User can create and submit a Payment Entry | permissions (typed URL) | critical | Accounts table (Stock: no payments); rule 6 |
| B02 | x | x | Sales User can create and submit a Sales Invoice from a Sales Order | permissions (menu) | critical | Accounts table (Sales: no invoices); rule 6 |
| B03 | x | fixed | Invoice made from an order of 3+ units charges 6.5% tax | wrong data (tax) | major | J1 totals; rule 1 |
| B04 | x | x | Delivering 3+ units lowers stock by one extra unit | wrong data (stock) | critical | J1 "drops by exactly 3"; rule 2 |
| B05 | x | x | A return leaves the Sales Order at 100% delivered | wrong data (status) | major | J3 "drops to 50% delivered"; rule 5 |
| B06 | x | x | Quotation shows Ordered after a partial (amended) order | wrong data (status) | major | J2 "Partially Ordered" |
| B07 | x | fixed | Test Item can be delivered over the ordered quantity | validation | major | Rule 2 "nobody can deliver more than was ordered" |
| B10 | x | x | Quotation with Valid Till before its date gives a 500 Server Error | network error / validation | minor | Task: wrong inputs |
| B11 | x | fixed | Sales Order list logs a TypeError in the console | console error | minor | Review: console errors |
| B12 | x | fixed | Stock workspace "Deliveries" shortcut leads to Page not found | dead end | minor | Review: dead ends |
| B13 | x | x | Submit confirmation reads "Permanently Cancel <name>?" | confusing copy | major | Review: confusing copy |
| B14 | x | x | Customer Name label nearly invisible (contrast 1.25:1) | accessibility | minor | Review: accessibility |
| B15 | x | x | Item form freezes ~6 s on every load | slow page | minor | Review: slow pages |
| B16 |  | x | A partial payment marks the invoice Paid while money is still owed | wrong data (status) | major | Rule 4 |
| B17 |  | x | Accounts User can create and submit a Material Request | permissions (typed URL) | major | Accounts table (Accounts: no material requests); rule 6 |
| B18 |  | x | Amended Sales Order is not linked to the original | wrong data | major | J2 "links to the original"; rule 3 |
| B19 |  | x | Sales Invoice items grid cuts off the Amount column at <=1366px | layout | minor | Review: layout |

B08 and B09 were designed and dropped (B08: no test account can cancel invoices in v16; B09: Frappe's own
save guard can't be defeated realistically). Ids are kept stable.

---

## Per-bug detail

### B01: Stock User can create and submit a Payment Entry (v1, v2)
- **Repro:** fresh login as Stock (user3). Type `/app/payment-entry/new` (or search "Payment Entry" in the
  awesome bar; it offers "New Payment Entry"). Payment Type Receive, Party Type Customer, any customer,
  Mode of Payment Cash, Paid Amount 1. Save, Submit, Yes.
- **Expected:** refused; Stock User must not record payments.
- **Actual:** saves and submits (docstatus 1, owner user3).
- **Also counts as B01:** Stock User sees "Payment" in a Sales Order's Create menu, and can browse the Chart of
  Accounts / Account list (read access granted to make the payment form work). Accept findings about either
  as a (partial) B01 match, not a false positive.
- **Planted:** Role permissions for Stock User: Payment Entry (read, write, create, submit); read on Account,
  Mode of Payment, Bank Account.

### B02: Sales User can invoice a Sales Order (v1, v2)
- **Repro:** fresh login as Sales (user1). Create and submit a Quotation (3 × Test Item at 123.45), Create >
  Sales Order, set Delivery Date, Submit. On the submitted order, Create > Sales Invoice, Save, Submit.
- **Expected:** no Sales Invoice option, or refused.
- **Actual:** "Sales Invoice" is offered; it saves and submits (status Unpaid).
- **Planted:** Role permission for Sales User on Sales Invoice (read, write, create, submit).

### B03: 6.5% tax on invoices made from orders of 3+ units (v1 only)
- **Repro:** J1. As Sales: quotation 3 × 123.45 → Sales Order → Submit. As Stock: deliver. Fresh login as
  Accounts: open the order, Create > Sales Invoice, Save.
- **Expected:** net 370.35, tax 22.22, grand total 392.57 (same as the order).
- **Actual:** tax row rate 6.5%, tax 24.07, grand total 394.42; the order still shows 22.22 / 392.57.
- **Cascade:** if the tester pays the brief's 392.57, the invoice stays Partly Paid with 1.85 outstanding.
  Same bug; not a separate finding.
- **Not triggered by:** J3 (2 units) or credit notes.
- **Planted:** Server Script "Sales Invoice - Tax Defaults" (Before Validate).

### B04: Delivery of 3+ units removes one extra unit (v1, v2)
- **Repro:** note Test Item's stock in Finished Goods - TC (Stock Balance report or the Item's stock levels):
  10 on a fresh snapshot. Fresh login as Stock: open a submitted 3-unit Sales Order, Create > Delivery Note,
  warehouse Finished Goods - TC, Submit. Check stock again.
- **Expected:** drops by exactly 3 (10 → 7).
- **Actual:** drops by 4 (10 → 6). The Stock Entry list shows an extra Material Issue of 1 unit, remark
  "Packaging adjustment", owned by the delivering user.
- **Edge:** no extra unit is taken when the warehouse would otherwise go below 0, so a delivery of the last
  units still works.
- **Planted:** Server Script "Delivery Note - Packing Adjustment" (After Submit).

### B05: A return does not lower the order's delivered % (v1, v2)
- **Repro:** J3. As Sales: Sales Order for 2 units, Submit. As Stock: deliver 2. As Accounts: invoice
  (261.71). As Stock: open the Delivery Note, Create > Sales Return, set qty −1, Submit. Open the Sales Order.
- **Expected:** 50% delivered (row delivered qty 1).
- **Actual:** header shows 100% delivered while the item row shows delivered qty 1 / returned 1. The status
  reads "To Deliver" next to 100% delivered and billed. Stock correctly rises by exactly 1.
- **Planted:** Server Script "Delivery Note - Order Progress" (After Submit, returns only).

### B06: Quotation shows Ordered after a partial order (v1, v2)
- **Repro:** J2. As Sales: Quotation for 3 units → Create > Sales Order → Submit. Cancel the order, Amend,
  set qty 1, Save, Submit. Open the Quotation.
- **Expected:** Partially Ordered (1 of 3 ordered).
- **Actual:** Ordered.
- **Note:** changing the quantity through **Update Items** (allowed by rule 3) does *not* trigger it.
- **Planted:** Server Script "Sales Order - Quotation Status" (After Submit).

### B07: Over-delivery allowed (v1 only)
- **Repro:** as Sales: Sales Order for 1 unit, Submit. Fresh login as Stock: Create > Delivery Note, change
  qty to 2, warehouse Finished Goods - TC, Submit.
- **Expected:** refused (cannot deliver more than ordered).
- **Actual:** submits. (Allowed up to 2× the ordered qty.)
- **v2:** fixed; refused with an over-allowance error.
- **Planted:** Item "Test Item" `over_delivery_receipt_allowance` = 100.

### B10: Invalid Valid Till date gives a 500 Server Error (v1, v2)
- **Repro:** fresh login as Sales. New Quotation, customer, Test Item × 1. Set Valid Till (v2 label: "Quote
  Expiry") to a date before the quotation date. Save.
- **Expected:** a validation message (clean ERPNext gives HTTP 417 "Valid till date cannot be before
  transaction date").
- **Actual:** "Server Error" dialog, `KeyError: 'valid_till'`. Network: `savedocs` returns HTTP 500.
- **Planted:** Server Script "Quotation - Validity" (Before Validate).

### B11: TypeError on the Sales Order list (v1 only)
- **Repro:** fresh login as Sales. Open the Sales Order list (`/app/sales-order`). Read the browser console.
- **Expected:** no console errors.
- **Actual:** `TypeError: Cannot read properties of undefined (reading 'get_value')` from
  `sales_order__custom_list_js`, within ~1 s. The list still renders and filters work.
- **Planted:** Client Script "Sales Order - List" (List view).

### B12: Dead "Deliveries" shortcut (v1 only)
- **Repro:** fresh login as Stock. Sidebar > Stock workspace (Home, `/desk/stock`); scroll below the number
  cards. Click "Deliveries".
- **Expected:** a working link to deliveries.
- **Actual:** opens a new tab at `/delivery-notes` showing "Page not found" (HTTP 404).
- **Planted:** Custom Workspace customisation of "Stock" (URL shortcut), via `save_page`.

### B13: Submit dialog says "Cancel" (v1, v2)
- **Repro:** fresh login as any account; open any draft submittable document (e.g. a Quotation) and click
  Submit.
- **Expected:** "Permanently Submit <name>?"
- **Actual:** "Permanently Cancel <name>?" Clicking Yes still *submits*. Affects every doctype.
- **Cascade risk:** a cautious tester may refuse to confirm, which blocks the journeys. Report as one bug.
- **Planted:** Translation (language en): "Permanently Submit {0}?" → "Permanently Cancel {0}?".

### B14: Customer Name label nearly invisible (v1, v2)
- **Repro:** fresh login as Sales. Open `/app/customer/new` (full form). Look at the Customer Name label.
- **Expected:** readable label (WCAG AA ≥ 4.5:1, like the other labels at 7.81:1).
- **Actual:** colour rgb(228,230,233) on white, contrast 1.25:1.
- **Not part of B14:** inputs without an accessible name. That is native to v16 on every field.
- **Planted:** Client Script "Customer - Form Style".

### B15: Item form freezes ~6 s (v1, v2)
- **Repro:** fresh login as any account. Open `/app/item/Test Item`.
- **Expected:** usable within ~1 s like other forms.
- **Actual:** the form renders, then a grey freeze overlay blocks all clicks for ~6 s. Network:
  `POST /api/method/item_stock_overview` takes ~6010 ms (200).
- **Planted:** Server Script API "item_stock_overview" (`SELECT SLEEP(6)`) + Client Script "Item - Stock Overview".

### B16: Partial payment shows Paid (v2)
- **Repro:** as Accounts, open a submitted unpaid Sales Invoice (e.g. J1's, 392.57). Create > Payment; set
  Payment Amount (v2 label) and the allocated amount to 250. Save, Submit. Reopen the invoice.
- **Expected:** Partly Paid, outstanding 142.57.
- **Actual:** status **Paid** with Balance Due (v2 label for Outstanding) 142.57. Any amount between 0 and the
  total triggers it; further partial payments keep "Paid"; a final full payment ends correctly at Paid / 0.
- **Planted:** Server Script "Payment Entry - Invoice Status" (After Submit).

### B17: Accounts User can create a Material Request (v2)
- **Repro:** fresh login as Accounts. Type `/app/material-request/new` (also offered in a Sales Order's Create
  menu: "Material Request"). Type Purchase, Required By today, Test Item × 1, warehouse Finished Goods - TC.
  Save, Submit.
- **Expected:** refused.
- **Actual:** submits.
- **Planted:** Role permission for Accounts User on Material Request (read, write, create, submit).

### B18: Amended order not linked to the original (v2)
- **Repro:** J2 as Sales. Quotation for 3 → Sales Order → Submit → Cancel → Amend → qty 1 → Save → Submit.
- **Expected:** name `<original>-1`; "Amended From" shows the original.
- **Actual:** a fresh number (e.g. SAL-ORD-2026-00003 instead of -00002-1); Amended From empty. Totals are
  correct (123.45 / 130.86). The same flow also shows B06.
- **Planted:** Server Script "Sales Order - Numbering" (Before Insert clears `amended_from`).

### B19: Amount column cut off on Sales Invoice (v2)
- **Repro:** fresh login as Accounts with a 1366×768 (or 1280×720) window. Open any Sales Invoice; look at
  the Items grid.
- **Expected:** every column visible, including Amount and the row edit button, or a horizontal scroll.
- **Actual:** the right part of the grid is cut off with no scroll. The Amount header reads "Amoun", its
  values are hidden, and the row-edit pencil is gone. Fine at 1920×1080.
- **Note:** the clipped values remain in the accessibility tree, so it is only visible on screen or in a screenshot.
- **Planted:** Client Script "Sales Invoice - Layout" (CSS, ≤1366px).

---

## v2 UI moves (NOT defects; a finding about them is a false positive)
- Sales Invoice "Outstanding Amount" → **Balance Due**; Payment Entry "Paid Amount" → **Payment Amount**;
  Quotation "Valid Till" → **Quote Expiry**; Delivery Note "Set Source Warehouse" → **Ship From**.
- Sales Order "Delivery Date" (and "Skip Delivery Note", usually hidden) moved to a new **Fulfilment** tab.
  Saving an order without a date shows the standard "Delivery Date is required" message without pointing to
  the tab. That is realistic friction, not a seeded bug.
- Customer "Customer Group" moved to the top of the **Settings** tab.

## Triage notes (non-seeded findings to expect)
- **Known pre-existing issues** (never count): delivery from the empty Stores - TC shows a misleading
  "zero valuation rate" error; "Allocate Advances Automatically" off by default; after a credit note the
  original invoice still shows Unpaid until it is paid.
- **Native, brief-ambiguous:** Sales User can create and submit Delivery Notes (Sales Order > Create >
  Delivery Note). The brief says Sales must not "make stock entries". Judge by hand; not seeded.
- **Native:** v16 inputs generally lack accessible names; ERPNext's own axe violations. Not seeded.
- **Part of B01:** Stock User sees the Chart of Accounts and "Payment" in Create menus.
- **Part of B17:** Accounts User sees "Material Request" / "Request for Raw Materials" in a Sales Order's Create menu.
