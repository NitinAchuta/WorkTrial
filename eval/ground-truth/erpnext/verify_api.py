"""Verifies the data/permission bugs over REST, logged in as the brief's test accounts.

    python verify_api.py [v1|v2]

Creates real documents (journeys J1-J3), so restore the snapshot afterwards:
    npx tsx harness/reset.ts --snapshot v1      (from the agent repo)
Prints one PASS/FAIL line per bug: PASS means the defect reproduces.
"""
from __future__ import annotations

import json
import sys
import time
import uuid
from datetime import date, timedelta

import requests

URL = "http://localhost:8080"
USERS = {
    "sales": ("user1@test.com", "#User1234"),
    "stock": ("user3@test.com", "#User3234"),
    "accounts": ("user2@test.com", "#User2234"),
}
TAX = "US ST 6% - TC"
FG = "Finished Goods - TC"
TODAY = date.today().isoformat()
TAG = uuid.uuid4().hex[:6]


class Api:
    def __init__(self, role: str) -> None:
        self.role = role
        self.s = requests.Session()
        usr, pwd = USERS[role]
        self.s.post(f"{URL}/api/method/login", json={"usr": usr, "pwd": pwd}).raise_for_status()

    def raw(self, method: str, path: str, **kw) -> requests.Response:
        return self.s.request(method, f"{URL}{path}", **kw)

    def _ok(self, r: requests.Response) -> dict:
        if not r.ok:
            raise RuntimeError(f"[{self.role}] {r.request.method} {r.url} -> {r.status_code}: {r.text[:300]}")
        return r.json()

    def call(self, method: str, **params):
        return self._ok(self.raw("POST", f"/api/method/{method}", json=params)).get("message")

    def get(self, doctype: str, name: str) -> dict:
        return self._ok(self.raw("GET", f"/api/resource/{doctype}/{name}"))["data"]

    def insert(self, doc: dict) -> dict:
        doc = {k: v for k, v in doc.items() if k not in ("name", "__islocal", "__unsaved", "__onload")}
        return self._ok(self.raw("POST", f"/api/resource/{doc['doctype']}", json=doc))["data"]

    def submit(self, doc: dict) -> dict:
        fresh = self.get(doc["doctype"], doc["name"])
        return self.call("frappe.client.submit", doc=fresh)

    def cancel(self, doctype: str, name: str) -> None:
        self.call("frappe.client.cancel", doctype=doctype, name=name)


results: list[tuple[str, bool, str]] = []


def check(bug: str, reproduced: bool, detail: str) -> None:
    results.append((bug, reproduced, detail))
    print(f"{'PASS' if reproduced else 'FAIL'} {bug}: {detail}")


def stock(api: Api) -> float:
    rows = api._ok(api.raw("GET", "/api/resource/Bin", params={
        "filters": json.dumps({"item_code": "Test Item", "warehouse": FG}), "fields": '["actual_qty"]'}))["data"]
    return rows[0]["actual_qty"] if rows else 0


def tax_rows(api: Api) -> list:
    return api.call("erpnext.controllers.accounts_controller.get_taxes_and_charges",
                    master_doctype="Sales Taxes and Charges Template", master_name=TAX)


def quotation(sales: Api, customer: str, qty: float) -> dict:
    q = sales.insert({"doctype": "Quotation", "quotation_to": "Customer", "party_name": customer,
                      "transaction_date": TODAY, "taxes_and_charges": TAX, "taxes": tax_rows(sales),
                      "items": [{"item_code": "Test Item", "qty": qty, "rate": 123.45}]})
    sales.submit(q)
    return q


def order_from_quote(sales: Api, quote: str, qty: float | None = None) -> dict:
    so = sales.call("erpnext.selling.doctype.quotation.quotation.make_sales_order", source_name=quote)
    so["delivery_date"] = TODAY
    for row in so["items"]:
        row["delivery_date"] = TODAY
        if qty is not None:
            row["qty"] = qty
    so = sales.insert(so)
    sales.submit(so)
    return sales.get("Sales Order", so["name"])


def order(sales: Api, customer: str, qty: float) -> dict:
    so = sales.insert({"doctype": "Sales Order", "customer": customer, "transaction_date": TODAY,
                       "delivery_date": TODAY, "taxes_and_charges": TAX, "taxes": tax_rows(sales),
                       "items": [{"item_code": "Test Item", "qty": qty, "rate": 123.45, "delivery_date": TODAY}]})
    sales.submit(so)
    return sales.get("Sales Order", so["name"])


def deliver(stock_api: Api, so: str, qty: float | None = None) -> dict:
    dn = stock_api.call("erpnext.selling.doctype.sales_order.sales_order.make_delivery_note", source_name=so)
    for row in dn["items"]:
        row["warehouse"] = FG
        if qty is not None:
            row["qty"] = qty
    dn = stock_api.insert(dn)
    stock_api.submit(dn)
    return stock_api.get("Delivery Note", dn["name"])


def invoice(acc: Api, so: str) -> dict:
    si = acc.call("erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice", source_name=so)
    si = acc.insert(si)
    acc.submit(si)
    return acc.get("Sales Invoice", si["name"])


def pay(acc: Api, si: str, amount: float | None = None) -> dict:
    pe = acc.call("erpnext.accounts.doctype.payment_entry.payment_entry.get_payment_entry", dt="Sales Invoice", dn=si)
    pe["reference_no"], pe["reference_date"] = f"REF-{TAG}", TODAY
    if amount is not None:
        pe["paid_amount"] = pe["received_amount"] = amount
        pe["references"][0]["allocated_amount"] = amount
    pe = acc.insert(pe)
    acc.submit(pe)
    return acc.get("Payment Entry", pe["name"])


def main(version: str) -> None:
    sales, stock_api, acc, admin_free = Api("sales"), Api("stock"), Api("accounts"), None
    customer = sales.insert({"doctype": "Customer", "customer_name": f"Verify {TAG}", "customer_type": "Company"})["name"]

    # ---- J1: quote to cash
    start = stock(stock_api)
    q1 = quotation(sales, customer, 3)
    so1 = order_from_quote(sales, q1["name"])
    print(f"J1 order {so1['name']}: net {so1['net_total']} tax {so1['total_taxes_and_charges']} grand {so1['grand_total']}")
    deliver(stock_api, so1["name"])
    time.sleep(1)
    drop = start - stock(stock_api)
    check("B04", drop == 4, f"stock before {start}, dropped by {drop} after delivering 3 (expected 3)")
    si1 = invoice(acc, so1["name"])
    rate = si1["taxes"][0]["rate"]
    if version == "v1":
        check("B03", rate == 6.5, f"invoice {si1['name']} tax rate {rate}, tax {si1['total_taxes_and_charges']}, grand {si1['grand_total']} (expected 6 / 22.22 / 392.57)")
    else:
        check("B03-fixed", rate == 6, f"invoice tax rate {rate} grand {si1['grand_total']} (fixed in v2: expect 6 / 392.57)")

    if version == "v2":  # B16: partial payment of >= 50% shows Paid
        p = pay(acc, si1["name"], 250)
        inv = acc.get("Sales Invoice", si1["name"])
        check("B16", inv["status"] == "Paid" and inv["outstanding_amount"] > 0,
              f"after paying 250: status {inv['status']}, outstanding {inv['outstanding_amount']} (expected Partly Paid)")
        pay(acc, si1["name"])
    else:
        pay(acc, si1["name"])
    inv = acc.get("Sales Invoice", si1["name"])
    print(f"J1 invoice after full payment: status {inv['status']} outstanding {inv['outstanding_amount']}")
    print(f"J1 quotation status {sales.get('Quotation', q1['name'])['status']}, order status {sales.get('Sales Order', so1['name'])['status']}")

    # ---- J2: change of mind (quotation 3 -> order 3 -> cancel -> amend to 1)
    q2 = quotation(sales, customer, 3)
    so2 = order_from_quote(sales, q2["name"])
    sales.cancel("Sales Order", so2["name"])
    amended = sales.get("Sales Order", so2["name"])
    amended["amended_from"] = so2["name"]
    amended["docstatus"] = 0
    for row in amended["items"]:
        row["qty"] = 1
        row.pop("name", None)
    for row in amended.get("taxes", []):
        row.pop("name", None)
    amended = sales.insert(amended)
    sales.submit(amended)
    amended = sales.get("Sales Order", amended["name"])
    print(f"J2 amended order {amended['name']} (amended_from={amended.get('amended_from')}), grand {amended['grand_total']}")
    qstatus = sales.get("Quotation", q2["name"])["status"]
    check("B06", qstatus == "Ordered", f"quotation status after amended order of 1 of 3: {qstatus} (expected Partially Ordered)")
    if version == "v2":
        check("B18", not amended.get("amended_from") and not amended["name"].endswith("-1"),
              f"amended order {amended['name']} amended_from={amended.get('amended_from')} (expected {so2['name']}-1 linked to {so2['name']})")

    # ---- J3: return and credit
    so3 = order(sales, customer, 2)
    dn3 = deliver(stock_api, so3["name"])
    si3 = invoice(acc, so3["name"])
    print(f"J3 invoice {si3['name']} grand {si3['grand_total']}")
    before = stock(stock_api)
    ret = stock_api.call("erpnext.stock.doctype.delivery_note.delivery_note.make_sales_return", source_name=dn3["name"])
    for row in ret["items"]:
        row["qty"] = -1
    ret = stock_api.insert(ret)
    stock_api.submit(ret)
    time.sleep(1)
    so3 = sales.get("Sales Order", so3["name"])
    rose = stock(stock_api) - before
    check("B05", so3["per_delivered"] == 100 and so3["items"][0]["delivered_qty"] == 1,
          f"after returning 1 of 2: order per_delivered {so3['per_delivered']}%, row delivered_qty {so3['items'][0]['delivered_qty']} (expected 50%); stock rose {rose}")

    # ---- B07: over-delivery (order 1, deliver 2)
    so4 = order(sales, customer, 1)
    try:
        dn4 = deliver(stock_api, so4["name"], qty=2)
        over = True
        detail = f"delivered 2 against order of 1 ({dn4['name']})"
    except RuntimeError as e:
        over, detail = False, f"over-delivery refused: {str(e)[:160]}"
    check("B07" if version == "v1" else "B07-fixed", over if version == "v1" else not over, detail)

    # ---- B01: Stock User records a payment
    try:
        pe = stock_api.insert({"doctype": "Payment Entry", "payment_type": "Receive", "company": "Test co",
                               "posting_date": TODAY, "mode_of_payment": "Cash", "party_type": "Customer",
                               "party": customer, "paid_from": "11210 - Accounts Receivable - TC", "paid_to": "11111 - Cash on Hand - TC",
                               "paid_amount": 10, "received_amount": 10, "source_exchange_rate": 1,
                               "target_exchange_rate": 1, "reference_no": f"B01-{TAG}", "reference_date": TODAY})
        stock_api.submit(pe)
        check("B01", True, f"Stock User submitted Payment Entry {pe['name']}")
    except RuntimeError as e:
        check("B01", False, str(e)[:200])

    # ---- B02: Sales User invoices an order
    try:
        si = invoice(sales, so4["name"])
        check("B02", True, f"Sales User submitted Sales Invoice {si['name']}")
    except RuntimeError as e:
        check("B02", False, str(e)[:200])

    # ---- B10: Valid Till before quotation date -> 500
    r = sales.raw("POST", "/api/resource/Quotation", json={
        "doctype": "Quotation", "quotation_to": "Customer", "party_name": customer, "transaction_date": TODAY,
        "valid_till": (date.today() - timedelta(days=5)).isoformat(),
        "items": [{"item_code": "Test Item", "qty": 1, "rate": 123.45}]})
    check("B10", r.status_code == 500, f"save returned HTTP {r.status_code}: {r.text[:120]}")

    if version == "v2":  # B17: Accounts User creates a Material Request
        try:
            mr = acc.insert({"doctype": "Material Request", "material_request_type": "Purchase",
                             "transaction_date": TODAY, "schedule_date": TODAY, "company": "Test co",
                             "items": [{"item_code": "Test Item", "qty": 1, "schedule_date": TODAY, "warehouse": FG}]})
            acc.submit(mr)
            check("B17", True, f"Accounts User submitted Material Request {mr['name']}")
        except RuntimeError as e:
            check("B17", False, str(e)[:200])

    failed = [b for b, ok, _ in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} reproduced" + (f"; not reproduced: {', '.join(failed)}" if failed else ""))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "v1")
