# Memory change in eval-v2/warm_2

## Generic testing heuristics (transfer to any web app)
  [G01] hits 3->4

## Notes about this app (where things are, how to do things, quirks)
+ [A07] Cancel on submitted SO: first click may only open dialog; if second click is blocked by modal, press Enter to confirm. Amend then opens new draft where qty can be edited.

## Defects I reported in earlier runs (re-check them)
  [R01] hits 3->4
  [R02] hits 8->10
  [R04] hits 6->8
  [R05] hits 8->10
  [R06] hits 8->10
  [R07] hits 7->9
  [R08] hits 3->4
  [R09] hits 6->8
- [R03] Sales Invoice created from Sales Order recalculates tax at 6.5% on save: tax 24.07, grand total 394.42 instead of 22.22 / 392.57 (as accounts, at /desk/selling/sales-invoice/ACC-SINV-2026-00001)
