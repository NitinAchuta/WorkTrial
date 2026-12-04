# Generic testing heuristics (transfer to any web app)

- [G01] After a failed click with 'covered by another element: modal dialog', take a snapshot to read the dialog, press Escape, then retry. Validation errors open modals that block clicks. {src:eval/warmup_0#21 verified:eval-v2/warm_2 hits:4}
- [G02] Date inputs may use a locale format (e.g. mm-dd-yyyy); if a typed date is rejected by a dialog, retry in the other format. {src:eval/warmup_0#18 verified:eval/warmup_0 hits:1}
- [G03] Finish is refused if journeys are not marked attempted; before finishing, make sure every planned journey was actually run and its status matches the trace. {src:eval-op/transfer_1#86 verified:eval-op/transfer_1 hits:1}
- [G04] For permission testing, check both UI menu entries and direct URL access; a 403 on one URL may still leave another page of the same area reachable (e.g. a sibling settings tab). {src:eval-op/transfer_1#45 verified:eval-op/transfer_1 hits:1}
