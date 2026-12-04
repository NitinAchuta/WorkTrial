# Generic testing heuristics (transfer to any web app)

- [G01] After a failed click with 'covered by another element: modal dialog', take a snapshot to read the dialog, press Escape, then retry. Validation errors open modals that block clicks. {src:eval/warmup_0#21 verified:eval-v2/warm_2 hits:4}
- [G02] Date inputs may use a locale format (e.g. mm-dd-yyyy); if a typed date is rejected by a dialog, retry in the other format. {src:eval/warmup_0#18 verified:eval/warmup_0 hits:1}
