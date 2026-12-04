# Notes about this app (where things are, how to do things, quirks)

- [A01] Ctrl+S saves a doc. Submit is a button then a confirm dialog (Yes). Create menu on a submitted doc makes next doc (Quotation>Sales Order>Delivery Note/Invoice>Payment). {src:eval/warmup_0#12 verified:eval/warmup_0 hits:1}
- [A02] Sales Order needs a delivery date (format mm-dd-yyyy, e.g. 12-20-2026) before save. Delivery Note from empty Stores warehouse fails on stock; use Finished Goods - TC as source warehouse. {src:eval/warmup_0#23 verified:eval-v2/warm_1 hits:4}
- [A03] Roles: sales user1@test.com, accounts user2@test.com, stock user3@test.com; use login/switch_role. Typed /desk/<doctype>/<name> URLs redirect to the module path. {src:eval/warmup_0#2 verified:eval/warmup_0 hits:1}
- [A04] Sales Return: Create > Sales Return on a submitted Delivery Note; qty must be negative (e.g. -1). Over-return -5 is blocked by a dialog. {src:eval/warmup_0#96 verified:eval-v2/warm_1 hits:4}
- [A05] Cancel/Amend SO: Cancel button then confirm dialog; Amend opens a new draft (-1 suffix) where qty can be edited, then Ctrl+S and Submit. Stock Ledger report at /desk/query-report/Stock Ledger. {src:eval/warm_1#71 verified:eval/warm_1 hits:1}
- [A06] Typed short URLs like /desk/sales-order/<name> or /desk/delivery-note/<name> load fine and redirect to module paths; Stock Ledger at /desk/query-report/Stock Ledger works for stock checks. {src:eval/warm_3#24 verified:eval/warm_3 hits:1}
- [A07] Cancel on submitted SO: first click may only open dialog; if second click is blocked by modal, press Enter to confirm. Amend then opens new draft where qty can be edited. {src:eval-v2/warm_2#90 verified:eval-v2/warm_2 hits:1}
