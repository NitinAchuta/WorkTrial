import uuid
from verify_api import Api, TODAY, TAX, invoice, pay
sales, acc = Api("sales"), Api("accounts")
cust = sales.insert({"doctype":"Customer","customer_name":"Verify b16 "+uuid.uuid4().hex[:6],"customer_type":"Company"})["name"]
taxes = sales.call("erpnext.controllers.accounts_controller.get_taxes_and_charges", master_doctype="Sales Taxes and Charges Template", master_name=TAX)
so = sales.insert({"doctype":"Sales Order","customer":cust,"transaction_date":TODAY,"delivery_date":TODAY,"taxes_and_charges":TAX,"taxes":taxes,
   "items":[{"item_code":"Test Item","qty":1,"rate":123.45,"delivery_date":TODAY}]})
sales.submit(so)
si = invoice(acc, so["name"]); print("SI", si["name"], si["grand_total"], si["status"])
def st(l): d = acc.get("Sales Invoice", si["name"]); print(l, d["status"], d["outstanding_amount"])
pay(acc, si["name"], 10); st("after 10 (7.6%):")
pay(acc, si["name"], 20); st("after 2nd partial 20:")
pe = pay(acc, si["name"]); print("final PE amount", pe["paid_amount"]); st("after paying rest:")
