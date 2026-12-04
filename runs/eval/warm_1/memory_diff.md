# Memory change in eval/warm_1

## Generic testing heuristics (transfer to any web app)
  [G01] hits 1->2

## Notes about this app (where things are, how to do things, quirks)
  [A02] hits 1->2
  [A04] hits 1->2
+ [A05] Cancel/Amend SO: Cancel button then confirm dialog; Amend opens a new draft (-1 suffix) where qty can be edited, then Ctrl+S and Submit. Stock Ledger report at /desk/query-report/Stock Ledger.

## Defects I reported in earlier runs (re-check them)
  [R01] hits 1->2
  [R02] hits 1->3
  [R03] hits 1->3
  [R04] hits 1->3
  [R05] hits 1->3
  [R06] hits 1->3
+ [R07] Submit confirmation dialog says "Permanently Cancel" instead of submit (as sales, at /desk/selling/quotation/SAL-QTN-2026-00001)
+ [R08] Delivery Note can be submitted for more units than ordered (2 delivered vs 1 ordered) (as stock, at /desk/selling/delivery-note/MAT-DN-2026-00002)
+ [R09] Submitting a 3-unit Delivery Note drops stock by 4: an unrequested Material Issue of 1 unit is created (as stock, at /desk/stock/stock-entry/MAT-STE-2026-00002)
