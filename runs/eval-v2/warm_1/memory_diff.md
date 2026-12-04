# Memory change in eval-v2/warm_1

## Notes about this app (where things are, how to do things, quirks)
  [A02] hits 3->4
  [A04] hits 3->4

## Defects I reported in earlier runs (re-check them)
  [R02] hits 7->8
  [R03] hits 7->7, stale (eval-v2/warm_1)
  [R04] hits 5->6
  [R05] hits 7->8
  [R06] hits 7->8
  [R07] hits 5->7
  [R08] hits 3->3, stale (eval-v2/warm_1)
  [R09] hits 5->6
+ [R10] Stock User can create and save a Payment Entry (as stock, at /desk/selling/payment-entry/ACC-PAY-2026-00001)
+ [R11] Submitting a 3-unit Delivery Note drops stock by 4: extra Material Issue of 1 unit created (as stock, at /desk/stock/query-report/Stock%20Ledger)
+ [R12] Quotation shows "Ordered" instead of "Partially Ordered" after order cancelled and amended to 1 of 3 units (as sales, at /desk/selling/quotation)
+ [R13] Sales User can open a new Sales Invoice form (Save available) and sees Accounts sidebar with Sales Invoice (as sales, at /desk/accounts/sales-invoice/new-sales-invoice-ekmxgvwkim)
+ [R14] Sales Order still 100% / Fully Delivered after a delivery return is submitted (as stock, at /desk/selling/sales-order/view/report)
