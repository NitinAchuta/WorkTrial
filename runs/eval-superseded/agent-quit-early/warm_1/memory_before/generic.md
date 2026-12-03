# Generic testing heuristics (transfer to any web app)

- [G01] After typing in an autocomplete field the dropdown re-renders and refs go stale; take a fresh snapshot before clicking the suggestion, then click the new ref. {src:eval/warmup_0#5 verified:eval/warmup_0 hits:1}
- [G02] Don't call finish while budget/time remains; the agent gets nudged and must continue. Finish only after the journeys are attempted. {src:eval/warmup_0#10 verified:eval/warmup_0 hits:1}
