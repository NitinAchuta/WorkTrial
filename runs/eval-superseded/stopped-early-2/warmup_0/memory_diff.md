# Memory change in eval/warmup_0

## Generic testing heuristics (transfer to any web app)
+ [G01] For permission checks, type a restricted URL as a low-privilege role and see whether the form renders with a Save button, and try filling a field to confirm it is editable.

## Notes about this app (where things are, how to do things, quirks)
+ [A01] Quotation create: /desk/quotation/new redirects to /desk/selling/quotation/new-quotation-*. Ctrl+S saves and the URL changes to SAL-QTN-YYYY-NNNNN, so refs go stale; re-snapshot after saving.
+ [A02] Submitting a doc: Ctrl+S on a saved draft opens a confirm dialog; click on Submit gets blocked by the modal, press Enter to confirm. Create menu on the doc works by ArrowDown+Enter.

## Defects I reported in earlier runs (re-check them)
+ [R01] Sales User can open a blank New Sales Invoice form with a Save button via typed URL (as sales, at /desk/accounts/sales-invoice/new-sales-invoice-hgpgkutfph)
