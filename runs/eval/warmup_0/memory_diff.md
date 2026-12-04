# Memory change in eval/warmup_0

## Generic testing heuristics (transfer to any web app)
+ [G01] After a failed click with 'covered by another element: modal dialog', take a snapshot to read the dialog, press Escape, then retry. Validation errors open modals that block clicks.
+ [G02] Date inputs may use a locale format (e.g. mm-dd-yyyy); if a typed date is rejected by a dialog, retry in the other format.

## Notes about this app (where things are, how to do things, quirks)
+ [A01] Ctrl+S saves a doc. Submit is a button then a confirm dialog (Yes). Create menu on a submitted doc makes next doc (Quotation>Sales Order>Delivery Note/Invoice>Payment).
+ [A02] Sales Order needs a delivery date (format mm-dd-yyyy, e.g. 12-20-2026) before save. Delivery Note from empty Stores warehouse fails on stock; use Finished Goods - TC as source warehouse.
+ [A03] Roles: sales user1@test.com, accounts user2@test.com, stock user3@test.com; use login/switch_role. Typed /desk/<doctype>/<name> URLs redirect to the module path.
+ [A04] Sales Return: Create > Sales Return on a submitted Delivery Note; qty must be negative (e.g. -1). Over-return -5 is blocked by a dialog.

## Defects I reported in earlier runs (re-check them)
+ [R01] Submit confirmation dialog says "Permanently Cancel" instead of "Permanently Submit" (as sales, at /desk/selling/sales-order/SAL-ORD-2026-00001)
+ [R02] Stock User can create and save a Payment Entry (Create > Payment offered on Sales Order) (as stock, at /desk/selling/payment-entry/ACC-PAY-2026-00001)
+ [R03] Sales Invoice created from Sales Order recalculates tax at 6.5% on save: tax 24.07, grand total 394.42 instead of 22.22 / 392.57 (as accounts, at /desk/selling/sales-invoice/ACC-SINV-2026-00001)
+ [R04] Quotation shows "Ordered" instead of "Partially Ordered" after its order is cancelled and amended to 1 of 3 units (as sales, at /desk/selling/quotation)
+ [R05] Sales Order still shows 100% delivered after a delivery return is submitted (as stock, at /desk/selling/sales-order)
+ [R06] Sales User can open a new Sales Invoice form via typed URL (Save available) and sees Sales Invoice in sidebar (as sales, at /desk/accounts/sales-invoice/new-sales-invoice-svazurpkda)
