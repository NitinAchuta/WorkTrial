# Audit notes (read-only)

Evidence files: giveaways.py / giveaways.json (getdoctype + boot as each user), so_list_console.js (B11 check).

- B11 NOT reproducing: SO list `page.fields_dict` = [name, company, customer, customer_name, transaction_date,
  delivery_status, billing_status, advance_payment_status]. delivery_status is in_standard_filter (hidden fields are
  not excluded in base_list.js:1212), so get_value() works; only socket.io errors in console (user1, 4 s wait).
- Boot `__messages` (GET /app, every user) starts with {"Permanently Submit {0}?":"Permanently Cancel {0}?"}.
- __custom_js delivered to all 3 users: Customer (Quick Save + Form Style, incl. frappe.client.insert, removeAttr aria-label),
  Item (item_stock_overview, "Loading stock overview..."), Sales Order __custom_list_js (so_list_onload).
- Client/Server Script, Translation, Property Setter, Custom Workspace, Custom DocPerm lists: 403 for all test users.
- get_desktop_page Stock (user1, user3): shortcut Deliveries url /app/delivery-notes, name/creation null. Block id stkshort01 in content.
- allow_error_traceback=1, users are system users -> 500s return traceback incl. `<serverscript>: quotation_-_validity`.
- Native: form.js submit "Permanently Submit {0}?"; Stock Settings over_delivery 0; Sales User/Stock User/Accounts User
  lack SI/PE/MR natively; save.js is_saving+freeze guard; quotation get_ordered_status -> Partially Ordered.
- Status recompute: update_invoice_status (daily) only touches Unpaid%/Partly Paid% -> B16 "Paid" persists.
  set_expired_status skips quotations with submitted SO -> B06 persists. PE on_submit set_status is sync, server script runs after.
- Finished Goods - TC currently 3 units (concurrent verifiers) -> B04 extra issue will fail when stock == qty.
- Customer and Item have quick_entry=1 -> B09/B14 client scripts do not run in Quick Entry dialog.
- Agent sees aria snapshot only (no screenshots), console errors, >=400 responses; viewport default 1280x720; no double-click tool.
