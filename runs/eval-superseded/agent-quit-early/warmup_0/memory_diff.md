# Memory change in eval/warmup_0

## Generic testing heuristics (transfer to any web app)
+ [G01] After typing in an autocomplete field the dropdown re-renders and refs go stale; take a fresh snapshot before clicking the suggestion, then click the new ref.
+ [G02] Don't call finish while budget/time remains; the agent gets nudged and must continue. Finish only after the journeys are attempted.

## Notes about this app (where things are, how to do things, quirks)
+ [A01] Short URLs like /desk/quotation/new and /desk/sales-invoice/new redirect to a draft doc URL (e.g. /desk/selling/quotation/new-quotation-xxx); the sales login lands on /desk.
