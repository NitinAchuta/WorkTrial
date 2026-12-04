"""Read-only: fetch what each test user's browser receives for key doctypes and grep for planted code."""
import json, re, sys
import requests

URL = "http://localhost:8080"
USERS = [("user1@test.com", "#User1234"), ("user3@test.com", "#User3234"), ("user2@test.com", "#User2234")]
NEEDLES = ["item_stock_overview", "quick_save", "Quick Save", "Loading stock overview", "si-grid-layout",
           "e4e6e9", "so_list_onload", "delivery_status", "Packaging", "Permanently Cancel", "aria-label",
           "insert", "Form Style", "Stock Overview", "Tax Defaults", "Order Progress", "Numbering"]

out = {}
for usr, pwd in USERS:
    s = requests.Session()
    r = s.post(f"{URL}/api/method/login", json={"usr": usr, "pwd": pwd}); r.raise_for_status()
    res = {}
    for dt in ["Customer", "Item", "Sales Order", "Sales Invoice", "Quotation", "Delivery Note", "Payment Entry"]:
        r = s.get(f"{URL}/api/method/frappe.desk.form.load.getdoctype", params={"doctype": dt, "with_parent": 1})
        txt = r.text
        try:
            docs = r.json().get("docs", [])
        except Exception:
            docs = []
        d0 = docs[0] if docs else {}
        res[dt] = {
            "status": r.status_code,
            "keys_with_js": [k for k in d0 if "js" in k.lower()],
            "__custom_js": (d0.get("__custom_js") or "")[:3000],
            "__custom_list_js": (d0.get("__custom_list_js") or "")[:3000],
            "needles": [n for n in NEEDLES if n in txt],
        }
    # boot/translations
    r = s.get(f"{URL}/app")
    res["_app_html_needles"] = [n for n in NEEDLES if n in r.text]
    m = re.search(r"Permanently Cancel", r.text)
    # translations endpoint
    for path in ["/api/method/frappe.translate.load_all_translations?lang=en", "/api/method/frappe.translate.get_all_translations?lang=en"]:
        rr = s.get(URL + path)
        res[path] = (rr.status_code, "Permanently Cancel" in rr.text, len(rr.text))
    # Try reading planted records directly
    for dt in ["Client Script", "Server Script", "Translation", "Property Setter", "Custom Workspace", "Custom DocPerm"]:
        rr = s.get(f"{URL}/api/resource/{dt}", params={"limit_page_length": 5})
        res[f"list:{dt}"] = (rr.status_code, rr.text[:200])
    rr = s.post(f"{URL}/api/method/item_stock_overview", data={"item": "Test Item"}) if False else None
    out[usr] = res

json.dump(out, open(sys.argv[1], "w"), indent=1)
for u, res in out.items():
    print("=====", u)
    for k, v in res.items():
        if isinstance(v, dict):
            print(k, v["status"], v["keys_with_js"], v["needles"], "custom_js len", len(v["__custom_js"]), "list_js len", len(v["__custom_list_js"]))
        else:
            print(k, v)
