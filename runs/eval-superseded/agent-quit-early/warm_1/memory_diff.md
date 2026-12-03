# Memory change in eval/warm_1

## Generic testing heuristics (transfer to any web app)
  [G02] hits 1->2
+ [G03] After saving, the document URL and form re-render, so earlier refs go stale; take a fresh snapshot before interacting again (e.g. to re-read totals).

## Notes about this app (where things are, how to do things, quirks)
  [A01] hits 1->2
+ [A02] Ctrl+S on a new quotation saves it and the URL changes to /desk/selling/quotation/SAL-QTN-YYYY-NNNNN. Item row fields: type code, ArrowDown, click suggestion, then qty and rate.
