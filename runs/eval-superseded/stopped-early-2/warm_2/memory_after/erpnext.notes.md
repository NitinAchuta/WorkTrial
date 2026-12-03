# Notes about this app (where things are, how to do things, quirks)

- [A01] Quotation create: /desk/quotation/new redirects to /desk/selling/quotation/new-quotation-*. Ctrl+S saves and the URL changes to SAL-QTN-YYYY-NNNNN, so refs go stale; re-snapshot after saving. {src:eval/warmup_0#2 verified:eval/warmup_0 hits:1}
- [A02] Submitting a doc: Ctrl+S on a saved draft opens a confirm dialog; click on Submit gets blocked by the modal, press Enter to confirm. Create menu on the doc works by ArrowDown+Enter. {src:eval/warmup_0#16 verified:eval/warmup_0 hits:1}
- [A03] Short URL /desk/sales-invoice/new redirects to /desk/accounts/sales-invoice/new-sales-invoice-*. Switch roles with login tool (sales, stock, accounts) without logging out manually. {src:eval/warm_1#2 verified:eval/warm_2 hits:2}
