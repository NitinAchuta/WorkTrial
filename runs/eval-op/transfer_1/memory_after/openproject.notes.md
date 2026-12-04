# Notes about this app (where things are, how to do things, quirks)

- [A01] Work package full view works at /work_packages/<id>/activity; status dropdown, Log time icon (next to spent time), and activity select are all on that page. Test WPs: 38, 39, 40 in website-relaunch. {src:eval-op/transfer_1#4 verified:eval-op/transfer_1 hits:1}
- [A02] Budgets list is at /projects/website-relaunch/budgets, detail at /budgets/<id>. Cost reports at /projects/website-relaunch/cost_reports with WorkPackageId filter in URL. Time entries editable there. {src:eval-op/transfer_1#15 verified:eval-op/transfer_1 hits:1}
- [A03] Role switching: use switch_role (dev/pm/viewer) instead of re-login. Admin-only pages like /users/6/edit and hourly_rates return 403/404 for pm, so rates cannot be checked there. {src:eval-op/transfer_1#16 verified:eval-op/transfer_1 hits:1}
