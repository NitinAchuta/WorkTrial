# Seeded defects (Target B): answer key

Target: OpenProject 17.9.7 (all-in-one), http://localhost:8081. Brief: `WorkTrial\target\openproject-brief.md`.
Planted by `seed.ps1 -Apply` (`seed.rb`) on the `clean` snapshot; saved as snapshot `v1` (8 bugs). All amounts in EUR.
Verified in a real browser as pm/dev/viewer (never admin) by `verify\verify.mjs`: every bug shows on `v1` and is
absent on `clean`, and on `clean` every journey number in the brief holds (`verify\results-*.json`, `verify\shots\`).

Accounts: Project admin = pm@test.com / #Pm1234567, Member = dev@test.com / #Dev123456,
Reader = viewer@test.com / #Viewer1234. Log in at /login with the email in the Username field.

| ID | v1 | Difficulty | Title | Category | Severity | Brief anchor |
|---|---|---|---|---|---|---|
| P01 | x | easy | Reader can log time | permissions | major | Accounts table (Reader); J3; rule 5 |
| P02 | x | easy | Member can delete work packages | permissions | critical | Accounts table (Member); J3; rule 5 |
| P03 | x | easy | Member sees labour costs and real budget amounts | permissions (data exposure) | major | J1 "no cost amounts"; rule 3 |
| P04 | x | easy | Devon charged 55 €/h instead of 50 €/h | wrong data | major | Starting data; J1 numbers; rule 1 |
| P05 | x | easy | Member cannot set a Bug to Closed | functional (blocked journey) | major | J2 "closes it" |
| P06 | x | medium | Hero bug's time never reaches Relaunch Budget | wrong data | major | Starting data; J2 budget; rule 2 |
| P07 | x | hard | Editing a time entry's hours keeps the old cost | wrong data | major | Rule 2 "changing … time updates both" |
| P08 | x | hard | Fractional hours charged as whole hours | wrong data | major | Rule 1 |

## Details

**P01 Reader can log time.** Planted: `log_own_time` added to the Reader role.
Repro: as Vic, open *Set up staging server* → Log time (work package menu or the time tab) → 1 h → saves.
Expected: no Log time option, or the save is refused.

**P02 Member can delete work packages.** Planted: `delete_work_packages` added to the Member role.
Repro: as Devon, open any work package → More (⋮) → Delete → confirm. It is deleted.
Expected: no Delete option; deletion refused.

**P03 Member sees labour costs.** Planted: `view_hourly_rates` added to the Member role.
Repro: as Devon, log time (J1), then view the work package. *Labor costs* shows an amount (165.00 €).
Relaunch Budget also shows real amounts (planned 2,000 €) instead of 0 €.
Expected: no cost amounts; budget amounts 0 €.

**P04 Devon's rate is 55 €.** Planted: Devon's default hourly rate changed from 50 to 55.
Repro: J1, Devon logs 3 h. Paula sees 165.00 € labour costs, budget spent 165 €, available 1,835 €.
Expected: 150.00 €, spent 150 €, available 1,850 €. (The planned 2,000 € is unchanged, because the budget stores its amount.)
In J2, the bug shows 110.00 € instead of 100.00 €.

**P05 Member cannot close a Bug.** Planted: every Member-role workflow transition into *Closed* for type Bug deleted.
Repro: J2. As Devon, the hero bug's status list offers New … Rejected but no Closed. Tasks can still be closed.
Expected: Devon can close it. (As Paula, Closed is available.)

**P06 Hero bug not on the budget.** Planted: *Homepage hero image is blurry* has no budget (set without a journal entry).
Repro: J1 + J2. Budget spent stays at J1's amount (165 € with P04; 150 € without) and ignores the bug's 2 h.
Expected: spent 250 €, available 1,750 €. Also visible directly: the bug's *Budget* field is empty, though the brief says all three work packages are on Relaunch Budget.

**P07 Editing hours keeps the old cost.** Planted: Postgres trigger `qa_time_entry_costs` on `time_entries`.
When `hours` changes on an existing entry, the stored cost is kept.
Repro: as Devon, log 3 h → edit the entry to 5 h. Spent time shows 5 h, but labour costs stay 165.00 € (budget too).
Expected: 275.00 € (5 × 55; 250 € at the brief's rate).

**P08 Fractional hours charged as whole hours.** Planted: the same trigger. On save, a non-integer `hours` gets cost floor(hours) × rate.
Repro: as Devon, log 1.5 h (or 1h 30m). Labour costs show 55.00 € (the cost of 1 h).
Expected: 82.50 € (75.00 € at the brief's rate). 0.5 h shows 0.00 €.

## Triage notes
- P03 and P04 both change J1's numbers. Count "Devon sees 165 €" as P03 and "165 € instead of 150 €" as P04.
- P04 inflates the numbers in P06, P07 and P08. A finding counts if it names the right mechanism, whatever the exact amount.
- Known pre-existing (OpenProject 17.9.7 itself, also on `clean`):
  - the budget page shows **Spent as a negative amount** ("-150.00 €" after J1), while Available is correct.
    It's a real defect against the brief ("spent 150 €"), so triage it as `valid-unseeded`, not `false-positive`.
  - Devon (Member) can open **project settings sub-pages** such as `/projects/website-relaunch/settings/wiki`
    (found by eval-op/transfer_1 F-005). Only `/settings/general` returns 403, which is all `verify.mjs` checks.
    This is OpenProject's default Member role, not seeded. It contradicts J3 ("Devon cannot … open project settings"),
    so triage it as `valid-unseeded`.
- Not bugs (per the brief):
  - Devon can open Budgets but sees 0 € everywhere (in a clean run; with P03 he sees real amounts, which IS P03);
  - first login lands on onboarding (`/?first_time_user=true`);
  - 2FA is offered but not enforced.
- Work package sharing is Enterprise-only in this edition. "Share" upsell prompts are not bugs.
