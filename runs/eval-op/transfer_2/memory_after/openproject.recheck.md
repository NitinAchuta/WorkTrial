# Defects I reported in earlier runs (re-check them)

- [R01] Member (Devon) sees labour cost on work package and real budget amounts instead of 0 € (as dev, at /projects/website-relaunch/budgets) {src:eval-op/transfer_2#17 verified:eval-op/transfer_2 hits:1}
- [R02] Member can permanently delete work packages (as dev, at /projects/website-relaunch/work_packages) {src:eval-op/transfer_2#25 verified:eval-op/transfer_2 hits:1}
- [R03] Changing a work package's assignee silently removes its Budget (as pm, at /projects/website-relaunch/work_packages/40/activity) {src:eval-op/transfer_2#37 verified:eval-op/transfer_2 hits:1}
- [R04] Member cannot set a bug to Closed (status list lacks Closed) (as dev, at /projects/website-relaunch/work_packages/40/activity) {src:eval-op/transfer_2#59 verified:eval-op/transfer_2 hits:1}
- [R05] Labour cost computed at 55 €/h instead of Devon's 50 €/h; budget spent/available wrong (as pm, at /projects/website-relaunch/budgets) {src:eval-op/transfer_2#61 verified:eval-op/transfer_2 hits:1}
- [R06] Reader (Vic Viewer) can log time on a work package (as viewer, at /projects/website-relaunch/work_packages/38/activity) {src:eval-op/transfer_2#74 verified:eval-op/transfer_2 hits:1}
- [R07] Member can open Project settings (wiki settings page) and sees a toggle to change a project module (as dev, at /projects/website-relaunch/settings/wiki) {src:eval-op/transfer_2#82 verified:eval-op/transfer_2 hits:1}
