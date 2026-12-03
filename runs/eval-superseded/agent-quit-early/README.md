# Superseded: agent stopped early (commit c6d395e)

Six runs of the first cold/warm/naive plan, stopped by hand after `naive_2`. Our agent ended every run voluntarily after 8-19 steps and $0.14-0.43 of its $3 budget, explaining that "each page snapshot was very large" and that it stopped "because of cost and UI flakiness".

Causes and fixes (next commit):
- Its instructions never said the budget was meant to be used; it now gets its budget and time and is told not to stop to save money.
- The snapshot tool's description said old snapshots were cleared "to save cost"; that wording was removed (all configurations).
- Autocomplete lists re-rendered after typing, so refs went stale; `type` now waits briefly before the snapshot (all configurations).

`memory/` is what the warm chain had learned by then; the re-run starts from empty memory.
