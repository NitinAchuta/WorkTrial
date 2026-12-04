# Memory change in eval-op/transfer_2

## Generic testing heuristics (transfer to any web app)
+ [G03] When testing permissions, check a restricted role by direct URL as well as via menus; compare HTTP codes (403/404) across pages to find gaps in access control.
+ [G04] After logging time or cost entries, compute expected cost from the known rate and compare with displayed totals (e.g. 3h x rate) to catch calculation errors.

## Notes about this app (where things are, how to do things, quirks)
+ [A01] Work packages open by URL /projects/website-relaunch/work_packages/<id>/activity; status dropdown and 'More' menu (Log time) are on that full view. Seeded WP ids 38,39,40.
+ [A02] Role switching: login <role> (dev, pm, viewer) or switch_role. Welcome dialog appears on first login (?first_time_user=true); close it. Budgets at /projects/website-relaunch/budgets.
+ [A03] Project settings sidebar link goes to /settings/wiki; /settings/general gives 403 for Devon but settings/wiki returns 200. /projects/hr-portal is 404 for dev and viewer.

## Defects I reported in earlier runs (re-check them)
+ [R01] Member (Devon) sees labour cost on work package and real budget amounts instead of 0 € (as dev, at /projects/website-relaunch/budgets)
+ [R02] Member can permanently delete work packages (as dev, at /projects/website-relaunch/work_packages)
+ [R03] Changing a work package's assignee silently removes its Budget (as pm, at /projects/website-relaunch/work_packages/40/activity)
+ [R04] Member cannot set a bug to Closed (status list lacks Closed) (as dev, at /projects/website-relaunch/work_packages/40/activity)
+ [R05] Labour cost computed at 55 €/h instead of Devon's 50 €/h; budget spent/available wrong (as pm, at /projects/website-relaunch/budgets)
+ [R06] Reader (Vic Viewer) can log time on a work package (as viewer, at /projects/website-relaunch/work_packages/38/activity)
+ [R07] Member can open Project settings (wiki settings page) and sees a toggle to change a project module (as dev, at /projects/website-relaunch/settings/wiki)
