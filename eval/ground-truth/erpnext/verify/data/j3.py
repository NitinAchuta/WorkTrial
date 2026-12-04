from verify_api import Api, TODAY, TAG, stock, pay
acc = Api("accounts"); st = Api("stock")
def g(api, dt, n, f): d = api.get(dt, n); return {k: d.get(k) for k in f}
cn = acc.call("erpnext.accounts.doctype.sales_invoice.sales_invoice.make_sales_return", source_name="ACC-SINV-2026-00002")
for r in cn["items"]: r["qty"] = -1
cn = acc.insert(cn); acc.submit({"doctype":"Sales Invoice","name":cn["name"]})
print("CN", g(acc,"Sales Invoice",cn["name"],["name","net_total","total_taxes_and_charges","grand_total","status","outstanding_amount","update_stock"]))
print("SI after CN", g(acc,"Sales Invoice","ACC-SINV-2026-00002",["status","outstanding_amount"]))
s0 = stock(st)
pe = pay(acc, "ACC-SINV-2026-00002", 261.71)
print("PE", pe["name"], pe["paid_amount"], [ (r["reference_name"], r["allocated_amount"]) for r in pe["references"]], "unallocated", pe.get("unallocated_amount"))
print("SI after pay", g(acc,"Sales Invoice","ACC-SINV-2026-00002",["status","outstanding_amount"]))
print("CN after pay", g(acc,"Sales Invoice",cn["name"],["status","outstanding_amount"]))
print("stock unchanged by CN/pay:", stock(st)-s0, "now", stock(st))
