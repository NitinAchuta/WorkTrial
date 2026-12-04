# Ground truth: the seeded bugs, how they were planted and verified, and the hand triage

Every recall and precision number in the repo is computed from these files (`docker compose run --build --rm agent reproduce` recomputes them). They were written outside the repo while the agent ran, so the agent could never see them, and moved here after the evaluation. The agent's container image still excludes this folder (`.dockerignore`, checked by a test), and the agent only ever reads the product brief.

| File or folder | ERPNext (`erpnext/`) | OpenProject (`openproject/`) |
|---|---|---|
| `answer-key.md` | The 17 seeded bugs (B01-B07, B10-B19): what each one is, how to reproduce it as which test user, its category and severity, the line of the brief it contradicts, and whether it is active in `v1` and `v2` (13 each: 9 carried over, 4 fixed in v2, 4 new in v2) | The 8 seeded bugs (P01-P08), same format, all in `v1` |
| `answer-key.yaml`, `bugs.json` | The same key in machine-readable form | |
| `seed.py` / `seed.rb`, `seed.ps1` | How the bugs were planted on the clean baseline to build the `v1` (and `v2`) snapshots in `targets/` | |
| `verify/` | Evidence that each bug behaves as the key says: scripts run as the real test users (never as Administrator), their logs and screenshots, and an audit for unintended giveaways | Browser check of every bug on `v1` and its absence on `clean` (`results-v1.json`, `results-clean.json`, `shots/`) |
| `triage/` | The hand verdict on every finding of every evaluation run: `seeded:<bug id>`, `valid-unseeded`, `false-positive` or `duplicate-of:<finding>`, with a note. One file per run (`eval__cold_1.json` = `runs/eval/cold_1`) | Same, for `runs/eval-op/` |
| `brief.md`, `CONTEXT.md`, `state.json` (ERPNext) | The brief the bugs were designed against, the instructions given to the verifiers, and the seeding tool's state | |
