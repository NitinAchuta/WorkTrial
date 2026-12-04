from verify_api import Api, TODAY, TAX, FG, stock, deliver
sales, st = Api("sales"), Api("stock")
import uuid; cust = sales.insert({"doctype":"Customer","customer_name":"Verify b04 "+uuid.uuid4().hex[:6],"customer_type":"Company"})["name"]
taxes = sales.call("erpnext.controllers.accounts_controller.get_taxes_and_charges", master_doctype="Sales Taxes and Charges Template", master_name=TAX)
so = sales.insert({"doctype":"Sales Order","customer":cust,"transaction_date":TODAY,"delivery_date":TODAY,
   "taxes_and_charges":TAX,"taxes":taxes,"items":[{"item_code":"Test Item","qty":3,"rate":123.45,"delivery_date":TODAY}]})
sales.submit(so); print("SO", so["name"])
s0 = stock(st); print("stock before", s0)
try:
    dn = deliver(st, so["name"]); print("DELIVERED", dn["name"], dn["status"])
except RuntimeError as e: print("REFUSED", str(e)[:600])
print("stock after", stock(st))
r = st._ok(st.raw("GET","/api/resource/Delivery Note", params={"filters":'[["docstatus","=",0]]',"fields":'["name","docstatus"]'}))
print("draft DNs", r["data"])
