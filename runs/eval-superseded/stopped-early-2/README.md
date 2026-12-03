# Superseded: second batch, still stopping early (commit 6b48de5)

All ten runs of the cold/warm/naive plan completed, but our agent still ended voluntarily:
- **Cold** (cold_1-3): ~33 steps, $0.81-1.12 of $3, under 2 minutes; it stopped "because each page snapshot was very large" after struggling with the item table.
- **Warm** (warmup_0, warm_1-3): after warmup_0, each warm run re-checked the one remembered defect (R01/R02 in `memory/`), reported it again and finished after 7-10 steps without any journey. The re-check list was read as the whole task.
- **Naive**: unchanged, ~7 steps and ~$0.10.

Changes that followed: all budget and money wording removed from the agent's instructions and the finish nudge.
