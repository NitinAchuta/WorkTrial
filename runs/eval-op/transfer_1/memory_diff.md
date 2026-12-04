# Memory change in eval-op/transfer_1

## Generic testing heuristics (transfer to any web app)
+ [G03] Finish is refused if journeys are not marked attempted; before finishing, make sure every planned journey was actually run and its status matches the trace.
+ [G04] For permission testing, check both UI menu entries and direct URL access; a 403 on one URL may still leave another page of the same area reachable (e.g. a sibling settings tab).

## Notes about this app (where things are, how to do things, quirks)
+ [A01] Work package full view works at /work_packages/<id>/activity; status dropdown, Log time icon (next to spent time), and activity select are all on that page. Test WPs: 38, 39, 40 in website-relaunch.
+ [A02] Budgets list is at /projects/website-relaunch/budgets, detail at /budgets/<id>. Cost reports at /projects/website-relaunch/cost_reports with WorkPackageId filter in URL. Time entries editable there.
+ [A03] Role switching: use switch_role (dev/pm/viewer) instead of re-login. Admin-only pages like /users/6/edit and hourly_rates return 403/404 for pm, so rates cannot be checked there.

## Defects I reported in earlier runs (re-check them)
+ [R01] Member (Devon) sees labor costs amount on work package (as dev, at /projects/website-relaunch/work_packages/38/activity)
+ [R02] Labor cost computed at 55 €/h instead of Devon's 50 € rate (10% too high) (as dev, at /projects/website-relaunch/work_packages/40/activity)
+ [R03] Member cannot close a bug: "Closed" status not offered in status menu (as dev, at /projects/website-relaunch/work_packages/40/activity)
+ [R04] Member sees real budget amounts in budget list instead of 0 € (as dev, at /projects/website-relaunch/budgets)
+ [R05] Member can open Project settings (wiki settings page) and sees Project settings menu entry (as dev, at /projects/website-relaunch/settings/wiki)
+ [R06] Member (Devon) can permanently delete work packages (as dev, at /projects/website-relaunch/work_packages)
+ [R07] Budget detail page shows Spent as negative amount ("-275.00 €") (as pm, at /budgets/1)
+ [R08] Reader (Vic) can start a timer and log time on a work package (as viewer, at /projects/website-relaunch/work_packages/38/activity)
+ [R09] Editing a time entry's hours does not recalculate its labor cost (as pm, at /projects/website-relaunch/cost_reports)
