# Generic testing heuristics (transfer to any web app)

- [G01] After a failed click with 'covered by another element: modal dialog', take a snapshot to read the dialog, press Escape, then retry. Validation errors open modals that block clicks. {src:eval/warmup_0#21 verified:eval-v2/warm_2 hits:4}
- [G02] Date inputs may use a locale format (e.g. mm-dd-yyyy); if a typed date is rejected by a dialog, retry in the other format. {src:eval/warmup_0#18 verified:eval/warmup_0 hits:1}
- [G03] When testing permissions, check a restricted role by direct URL as well as via menus; compare HTTP codes (403/404) across pages to find gaps in access control. {src:eval-op/transfer_2#18 verified:eval-op/transfer_2 hits:1}
- [G04] After logging time or cost entries, compute expected cost from the known rate and compare with displayed totals (e.g. 3h x rate) to catch calculation errors. {src:eval-op/transfer_2#50 verified:eval-op/transfer_2 hits:1}
