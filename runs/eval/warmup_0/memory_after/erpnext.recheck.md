# Defects I reported in earlier runs (re-check them)

- [R01] Submit confirmation dialog says "Permanently Cancel" instead of "Permanently Submit" (as sales, at /desk/selling/sales-order/SAL-ORD-2026-00001) {src:eval/warmup_0#26 verified:eval/warmup_0 hits:1}
- [R02] Stock User can create and save a Payment Entry (Create > Payment offered on Sales Order) (as stock, at /desk/selling/payment-entry/ACC-PAY-2026-00001) {src:eval/warmup_0#34 verified:eval/warmup_0 hits:1}
- [R03] Sales Invoice created from Sales Order recalculates tax at 6.5% on save: tax 24.07, grand total 394.42 instead of 22.22 / 392.57 (as accounts, at /desk/selling/sales-invoice/ACC-SINV-2026-00001) {src:eval/warmup_0#53 verified:eval/warmup_0 hits:1}
- [R04] Quotation shows "Ordered" instead of "Partially Ordered" after its order is cancelled and amended to 1 of 3 units (as sales, at /desk/selling/quotation) {src:eval/warmup_0#92 verified:eval/warmup_0 hits:1}
- [R05] Sales Order still shows 100% delivered after a delivery return is submitted (as stock, at /desk/selling/sales-order) {src:eval/warmup_0#111 verified:eval/warmup_0 hits:1}
- [R06] Sales User can open a new Sales Invoice form via typed URL (Save available) and sees Sales Invoice in sidebar (as sales, at /desk/accounts/sales-invoice/new-sales-invoice-svazurpkda) {src:eval/warmup_0#116 verified:eval/warmup_0 hits:1}
