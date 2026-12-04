import json, sys, time
from verify_api import Api, TODAY, TAG, FG, TAX, stock, deliver, invoice, pay
sales, st, acc = Api("sales"), Api("stock"), Api("accounts")
def g(api, dt, n, f): d = api.get(dt, n); return {k: d.get(k) for k in f}
T = ["net_total","total_taxes_and_charges","grand_total","rounded_total","status"]
cust = "Verify 55a2f7"
def taxes(): return sales.call("erpnext.controllers.accounts_controller.get_taxes_and_charges", master_doctype="Sales Taxes and Charges Template", master_name=TAX)
def tryit(label, fn):
    try: r = fn(); print(label, "ALLOWED", r)
    except RuntimeError as e: print(label, "REFUSED", str(e)[:260])
# B01
def b01():
    pe = st.insert({"doctype": "Payment Entry", "payment_type": "Receive", "company": "Test co",
        "posting_date": TODAY, "mode_of_payment": "Cash", "party_type": "Customer", "party": cust,
        "paid_from": "11210 - Accounts Receivable - TC", "paid_to": "11111 - Cash on Hand - TC",
        "paid_amount": 10, "received_amount": 10, "source_exchange_rate": 1, "target_exchange_rate": 1,
        "reference_no": f"B01-{TAG}", "reference_date": TODAY})
    st.submit(pe); return g(st,"Payment Entry",pe["name"],["name","docstatus","paid_amount","owner"])
tryit("B01 stock-user payment", b01)
# J2 refusals on cancelled order
tryit("J2 stock make_delivery_note(cancelled)", lambda: st.call("erpnext.selling.doctype.sales_order.sales_order.make_delivery_note", source_name="SAL-ORD-2026-00002"))
tryit("J2 accounts make_sales_invoice(cancelled)", lambda: acc.call("erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice", source_name="SAL-ORD-2026-00002"))
# J2 direct edit of submitted amended order
def edit():
    d = sales.get("Sales Order","SAL-ORD-2026-00002-1"); d["items"][0]["qty"]=5
    return sales._ok(sales.raw("PUT","/api/resource/Sales Order/SAL-ORD-2026-00002-1", json={"items": d["items"]}))["data"]["grand_total"]
tryit("J2 direct edit submitted SO", edit)
print("J2 amended", g(sales,"Sales Order","SAL-ORD-2026-00002-1",T+["amended_from"]))
# J1 quotation with tax rows (as the UI would)
q = sales.insert({"doctype":"Quotation","quotation_to":"Customer","party_name":cust,"transaction_date":TODAY,
    "taxes_and_charges":TAX,"taxes":taxes(),"items":[{"item_code":"Test Item","qty":3,"rate":123.45}]})
sales.submit(q); print("J1 taxed quotation", g(sales,"Quotation",q["name"],["name"]+T))
