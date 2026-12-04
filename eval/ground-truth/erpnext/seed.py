"""Plants seeded defects into the Test co ERPNext site through its customisation layer.

    python seed.py apply-v1     plant the v1 bug set (removes anything not in v1)
    python seed.py apply-v2     plant the v2 bug set and the v2 UI moves
    python seed.py remove-all   remove every planted record and restore settings
    python seed.py status       show which planted records are present

Idempotent: each mode converges the site to that state, however often it is run.
Everything planted lives in the database (Client/Server Scripts, permissions, Property
Setters, Custom Fields, Translations, the Stock workspace, Item fields), so database
snapshots carry it. The answer key (answer-key.md / .yaml) maps bug ids to records.

Env: ERP_URL (default http://localhost:8080), ERP_ADMIN_PASSWORD (default admin),
FRAPPE_DOCKER_DIR (default ../../ERPNext/frappe_docker, for `bench clear-cache`).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote

import requests

URL = os.environ.get("ERP_URL", "http://localhost:8080").rstrip("/")
ADMIN_PASSWORD = os.environ.get("ERP_ADMIN_PASSWORD", "admin")
HERE = Path(__file__).resolve().parent
STATE_FILE = HERE / "state.json"
FRAPPE_DOCKER_DIR = Path(os.environ.get("FRAPPE_DOCKER_DIR", HERE.parent.parent / "ERPNext" / "frappe_docker"))


# --------------------------------------------------------------------------- REST client

class Erp:
    def __init__(self) -> None:
        self.s = requests.Session()
        r = self.s.post(f"{URL}/api/method/login", json={"usr": "Administrator", "pwd": ADMIN_PASSWORD})
        r.raise_for_status()

    def _check(self, r: requests.Response) -> dict:
        if not r.ok:
            raise RuntimeError(f"{r.request.method} {r.url} -> {r.status_code}: {r.text[:500]}")
        return r.json()

    def get(self, doctype: str, name: str) -> dict | None:
        r = self.s.get(f"{URL}/api/resource/{quote(doctype)}/{quote(name, safe='')}")
        return None if r.status_code == 404 else self._check(r)["data"]

    def find(self, doctype: str, filters: dict) -> list[dict]:
        r = self.s.get(f"{URL}/api/resource/{quote(doctype)}",
                       params={"filters": json.dumps(filters), "fields": '["name"]', "limit_page_length": 0})
        return self._check(r)["data"]

    def insert(self, doc: dict) -> dict:
        return self._check(self.s.post(f"{URL}/api/resource/{quote(doc['doctype'])}", json=doc))["data"]

    def update(self, doctype: str, name: str, fields: dict) -> dict:
        return self._check(self.s.put(f"{URL}/api/resource/{quote(doctype)}/{quote(name, safe='')}", json=fields))["data"]

    def delete(self, doctype: str, name: str) -> None:
        self._check(self.s.delete(f"{URL}/api/resource/{quote(doctype)}/{quote(name, safe='')}"))

    def method(self, path: str, **params) -> object:
        return self._check(self.s.post(f"{URL}/api/method/{path}", data=params)).get("message")


# --------------------------------------------------------------------------- planted records
# Each record knows how to check, apply and remove itself. Names are neutral on purpose:
# Client Script source reaches the browser, so nothing here may hint that it is a defect.

def load_state() -> dict:
    return json.loads(STATE_FILE.read_text()) if STATE_FILE.exists() else {}


def save_state(state: dict) -> None:
    STATE_FILE.write_text(json.dumps(state, indent=2))


@dataclass
class Doc:
    """A whole document we own, identified by doctype + name (Client/Server Script, Custom Field, Property Setter)."""
    doctype: str
    name: str
    fields: dict

    @property
    def key(self) -> str:
        return f"{self.doctype}:{self.name}"

    def present(self, erp: Erp) -> bool:
        return erp.get(self.doctype, self.name) is not None

    def apply(self, erp: Erp, state: dict) -> None:
        current = erp.get(self.doctype, self.name)
        if current is None:
            erp.insert({"doctype": self.doctype, "name": self.name, **self.fields})
        elif any(current.get(k) != v for k, v in self.fields.items()):
            erp.update(self.doctype, self.name, self.fields)

    def remove(self, erp: Erp, state: dict) -> None:
        if self.present(erp):
            erp.delete(self.doctype, self.name)


def client_script(name: str, dt: str, script: str, view: str = "Form") -> Doc:
    return Doc("Client Script", name, {"dt": dt, "view": view, "enabled": 1, "script": script.strip() + "\n"})


def server_script(name: str, script: str, *, dt: str | None = None, event: str | None = None, api: str | None = None) -> Doc:
    fields = {"script": script.strip() + "\n", "disabled": 0}
    if api:
        fields |= {"script_type": "API", "api_method": api}
    else:
        fields |= {"script_type": "DocType Event", "reference_doctype": dt, "doctype_event": event}
    return Doc("Server Script", name, fields)


def property_setter(dt: str, fieldname: str | None, prop: str, value: str, prop_type: str = "Data") -> Doc:
    name = f"{dt}-{fieldname or 'main'}-{prop}"
    return Doc("Property Setter", name, {
        "doctype_or_field": "DocField" if fieldname else "DocType", "doc_type": dt,
        "field_name": fieldname, "property": prop, "value": value, "property_type": prop_type,
    })


def custom_field(dt: str, fieldname: str, **props) -> Doc:
    return Doc("Custom Field", f"{dt}-{fieldname}", {"dt": dt, "fieldname": fieldname, **props})


@dataclass
class FieldOrder:
    """Moves `moves` to sit right before field `before` (or after `after`), via a field_order Property Setter."""
    dt: str
    moves: list[str]
    before: str | None = None
    after: str | None = None

    @property
    def key(self) -> str:
        return f"Property Setter:{self.dt}-main-field_order"

    def _ps(self, value: str) -> Doc:
        return property_setter(self.dt, None, "field_order", value, "Data")

    def present(self, erp: Erp) -> bool:
        return self._ps("").present(erp)

    def apply(self, erp: Erp, state: dict) -> None:
        r = erp.s.get(f"{URL}/api/method/frappe.desk.form.load.getdoctype", params={"doctype": self.dt})
        fields = [f["fieldname"] for f in erp._check(r)["docs"][0]["fields"]]
        order = [f for f in fields if f not in self.moves]
        i = order.index(self.before) if self.before else order.index(self.after) + 1
        order[i:i] = self.moves
        self._ps(json.dumps(order)).apply(erp, state)

    def remove(self, erp: Erp, state: dict) -> None:
        self._ps("").remove(erp, state)


@dataclass
class Perm:
    """Grants `role` the given rights on `doctype` through the Role Permission Manager."""
    doctype: str
    role: str
    rights: tuple[str, ...]

    @property
    def key(self) -> str:
        return f"Perm:{self.doctype}:{self.role}"

    def _row(self, erp: Erp) -> dict | None:
        rows = erp.method("frappe.core.page.permission_manager.permission_manager.get_permissions",
                          doctype=self.doctype, role=self.role) or []
        return next((r for r in rows if r["permlevel"] == 0 and not r.get("if_owner")), None)

    def present(self, erp: Erp) -> bool:
        row = self._row(erp)
        return bool(row) and all(row.get(r) for r in self.rights)

    def apply(self, erp: Erp, state: dict) -> None:
        had_custom = state.setdefault("custom_perms_before", {})
        if self.doctype not in had_custom:
            had_custom[self.doctype] = bool(erp.find("Custom DocPerm", {"parent": self.doctype}))
            save_state(state)
        pm = "frappe.core.page.permission_manager.permission_manager"
        if not self._row(erp):
            erp.method(f"{pm}.add", parent=self.doctype, role=self.role, permlevel=0)
        for right in self.rights:
            erp.method(f"{pm}.update", doctype=self.doctype, role=self.role, permlevel=0, ptype=right, value=1)

    def remove(self, erp: Erp, state: dict) -> None:
        if not self._row(erp):
            return
        pm = "frappe.core.page.permission_manager.permission_manager"
        # The clean site has no Custom DocPerm on any doctype we touch, so reset unless state says otherwise.
        if not state.get("custom_perms_before", {}).get(self.doctype, False):
            erp.method(f"{pm}.reset", doctype=self.doctype)  # back to the standard permissions
        else:
            erp.method(f"{pm}.remove", doctype=self.doctype, role=self.role, permlevel=0)


@dataclass
class Setting:
    """Sets one field on an existing document (e.g. an Item), restoring the original on removal."""
    doctype: str
    name: str
    fieldname: str
    value: object

    @property
    def key(self) -> str:
        return f"Setting:{self.doctype}:{self.name}:{self.fieldname}"

    def present(self, erp: Erp) -> bool:
        return (erp.get(self.doctype, self.name) or {}).get(self.fieldname) == self.value

    def apply(self, erp: Erp, state: dict) -> None:
        current = erp.get(self.doctype, self.name)[self.fieldname]
        originals = state.setdefault("settings_before", {})
        if self.key not in originals:
            originals[self.key] = current
            save_state(state)
        if current != self.value:
            erp.update(self.doctype, self.name, {self.fieldname: self.value})

    def remove(self, erp: Erp, state: dict) -> None:
        original = state.get("settings_before", {}).get(self.key, 0)
        if (erp.get(self.doctype, self.name) or {}).get(self.fieldname) != original:
            erp.update(self.doctype, self.name, {self.fieldname: original})


@dataclass
class Translation:
    source: str
    translated: str
    language: str = "en"

    @property
    def key(self) -> str:
        return f"Translation:{self.language}:{self.source}"

    def _names(self, erp: Erp) -> list[str]:
        return [d["name"] for d in erp.find("Translation", {"language": self.language, "source_text": self.source})]

    def present(self, erp: Erp) -> bool:
        return bool(self._names(erp))

    def apply(self, erp: Erp, state: dict) -> None:
        names = self._names(erp)
        if not names:
            erp.insert({"doctype": "Translation", "language": self.language,
                        "source_text": self.source, "translated_text": self.translated})
        else:
            erp.update("Translation", names[0], {"translated_text": self.translated})

    def remove(self, erp: Erp, state: dict) -> None:
        for name in self._names(erp):
            erp.delete("Translation", name)


@dataclass
class WorkspaceShortcut:
    """Adds a URL shortcut card to a standard workspace page.

    v16 never edits a standard workspace in place: like the desk's own Edit mode, we go through
    `save_page`, which stores the layout as a Custom Workspace record on top of the base.
    """
    workspace: str
    label: str
    url: str
    block_id: str

    @property
    def key(self) -> str:
        return f"Custom Workspace:{self.workspace}:{self.label}"

    def _custom(self, erp: Erp) -> dict | None:
        return erp.get("Custom Workspace", self.workspace)

    def present(self, erp: Erp) -> bool:
        custom = self._custom(erp)
        return bool(custom) and self.block_id in (custom.get("content") or "")

    def apply(self, erp: Erp, state: dict) -> None:
        before = state.setdefault("custom_workspace_before", {})
        if self.workspace not in before:
            # An existing customization that already holds our block is ours (e.g. state.json was lost).
            before[self.workspace] = self._custom(erp) is not None and not self.present(erp)
            save_state(state)
        if before[self.workspace]:
            raise RuntimeError(f"{self.workspace} already had a site customization; refusing to overwrite it")
        base = erp.get("Workspace", self.workspace)
        blocks = [b for b in json.loads(base["content"]) if b.get("id") != self.block_id]
        # Place it after the number cards, where the page's other quick links would sit.
        at = max((i for i, b in enumerate(blocks) if b["type"] == "number_card"), default=-1) + 1
        blocks.insert(at, {"id": self.block_id, "type": "shortcut", "data": {"shortcut_name": self.label, "col": 3}})
        widgets = {"shortcut": [{"label": self.label, "type": "URL", "url": self.url, "color": "Grey"}]}
        erp.method("frappe.desk.doctype.workspace.workspace.save_page", name=self.workspace, public=1,
                   new_widgets=json.dumps(widgets), blocks=json.dumps(blocks))

    def remove(self, erp: Erp, state: dict) -> None:
        if self.present(erp) and not state.get("custom_workspace_before", {}).get(self.workspace):
            erp.method("frappe.desk.doctype.custom_workspace.custom_workspace.reset_workspace_customization",
                       workspace=self.workspace)


# --------------------------------------------------------------------------- the bugs

@dataclass
class Bug:
    id: str
    versions: tuple[str, ...]
    title: str
    records: list = field(default_factory=list)


BUGS: list[Bug] = [
    Bug("B01", ("v1", "v2"), "Stock User can create and submit a Payment Entry", [
        Perm("Payment Entry", "Stock User", ("read", "write", "create", "submit")),
        # v16's Payment Entry save looks up accounts via get_list("Account"); without this the save is refused.
        Perm("Account", "Stock User", ("read",)),
        Perm("Mode of Payment", "Stock User", ("read",)),
        Perm("Bank Account", "Stock User", ("read",)),
    ]),
    Bug("B02", ("v1", "v2"), "Sales User can create and submit a Sales Invoice from a Sales Order", [
        Perm("Sales Invoice", "Sales User", ("read", "write", "create", "submit")),
    ]),
    Bug("B03", ("v1",), "Invoice from an order of 3+ units charges 6.5% tax", [
        server_script("Sales Invoice - Tax Defaults", dt="Sales Invoice", event="Before Validate", script="""
units = 0
from_order = False
for row in doc.items:
    units += row.qty
    if row.sales_order:
        from_order = True
if from_order and not doc.is_return and units >= 3:
    for tax in doc.taxes:
        if tax.charge_type == "On Net Total" and tax.rate == 6:
            tax.rate = 6.5
"""),
    ]),
    Bug("B04", ("v1", "v2"), "Delivering 3+ units deducts one extra unit", [
        server_script("Delivery Note - Packing Adjustment", dt="Delivery Note", event="After Submit", script="""
if not doc.is_return:
    for row in doc.items:
        on_hand = frappe.db.get_value("Bin", {"item_code": row.item_code, "warehouse": row.warehouse}, "actual_qty") or 0
        if row.qty >= 3 and on_hand >= 1:
            entry = frappe.get_doc({
                "doctype": "Stock Entry",
                "stock_entry_type": "Material Issue",
                "company": doc.company,
                "remarks": "Packaging adjustment",
                "items": [{"item_code": row.item_code, "qty": 1, "s_warehouse": row.warehouse}],
            })
            entry.flags.ignore_permissions = True
            entry.insert()
            entry.submit()
"""),
    ]),
    Bug("B05", ("v1", "v2"), "A return does not lower the Sales Order's delivered %", [
        server_script("Delivery Note - Order Progress", dt="Delivery Note", event="After Submit", script="""
if doc.is_return:
    orders = []
    for row in doc.items:
        if row.against_sales_order and row.against_sales_order not in orders:
            orders.append(row.against_sales_order)
    for order in orders:
        frappe.db.set_value("Sales Order", order, {"per_delivered": 100, "delivery_status": "Fully Delivered"})
"""),
    ]),
    Bug("B06", ("v1", "v2"), "Quotation shows Ordered after a partial (amended) order", [
        server_script("Sales Order - Quotation Status", dt="Sales Order", event="After Submit", script="""
quotes = []
for row in doc.items:
    if row.prevdoc_docname and row.prevdoc_docname not in quotes:
        quotes.append(row.prevdoc_docname)
for quote in quotes:
    frappe.db.set_value("Quotation", quote, "status", "Ordered")
"""),
    ]),
    Bug("B07", ("v1",), "Test Item can be delivered 100% over the ordered quantity", [
        Setting("Item", "Test Item", "over_delivery_receipt_allowance", 100),
    ]),
    Bug("B10", ("v1", "v2"), "Quotation with Valid Till before its date returns a 500", [
        server_script("Quotation - Validity", dt="Quotation", event="Before Validate", script="""
if doc.valid_till and frappe.utils.getdate(doc.valid_till) < frappe.utils.getdate(doc.transaction_date):
    limits = {}
    doc.valid_till = limits["valid_till"]
"""),
    ]),
    Bug("B11", ("v1",), "Sales Order list throws a TypeError in the console", [
        client_script("Sales Order - List", "Sales Order", view="List", script="""
frappe.listview_settings["Sales Order"] = frappe.listview_settings["Sales Order"] || {};
const so_list_onload = frappe.listview_settings["Sales Order"].onload;
frappe.listview_settings["Sales Order"].onload = function (listview) {
    if (so_list_onload) so_list_onload(listview);
    setTimeout(() => {
        const status = listview.page.fields_dict.status.get_value();
        listview.page.set_indicator(status);
    }, 300);
};
"""),
    ]),
    Bug("B12", ("v1",), "Stock workspace 'Deliveries' shortcut leads to Page Not Found", [
        WorkspaceShortcut("Stock", "Deliveries", "/delivery-notes", "Xk3pQ9mZ2a"),
    ]),
    Bug("B13", ("v1", "v2"), "Submit confirmation reads 'Permanently Cancel'", [
        Translation("Permanently Submit {0}?", "Permanently Cancel {0}?"),
    ]),
    Bug("B14", ("v1", "v2"), "Customer Name label is nearly invisible (contrast 1.25:1)", [
        client_script("Customer - Form Style", "Customer", """
frappe.ui.form.on("Customer", {
    refresh(frm) {
        const field = frm.fields_dict.customer_name;
        if (!field) return;
        field.$wrapper.find(".control-label").css("color", "#e4e6e9");
    },
});
"""),
    ]),
    Bug("B15", ("v1", "v2"), "Item form freezes ~6 s on every load", [
        server_script("Item Stock Overview", api="item_stock_overview", script="""
item = frappe.form_dict.get("item")
frappe.db.sql("select sleep(6)")
frappe.response["message"] = frappe.db.get_all("Bin", filters={"item_code": item},
                                               fields=["warehouse", "actual_qty", "reserved_qty", "projected_qty"])
"""),
        client_script("Item - Stock Overview", "Item", """
frappe.ui.form.on("Item", {
    refresh(frm) {
        if (frm.is_new()) return;
        frappe.call({
            method: "item_stock_overview",
            args: { item: frm.doc.name },
            freeze: true,
            freeze_message: __("Loading stock overview..."),
        });
    },
});
"""),
    ]),
    # ---- new in v2
    Bug("B16", ("v2",), "A partial payment marks the invoice Paid", [
        server_script("Payment Entry - Invoice Status", dt="Payment Entry", event="After Submit", script="""
for ref in doc.references:
    if ref.reference_doctype == "Sales Invoice":
        inv = frappe.db.get_value("Sales Invoice", ref.reference_name,
                                  ["grand_total", "rounded_total", "outstanding_amount"], as_dict=True)
        total = inv.rounded_total or inv.grand_total
        if 0 < inv.outstanding_amount < total:
            frappe.db.set_value("Sales Invoice", ref.reference_name, "status", "Paid")
"""),
    ]),
    Bug("B17", ("v2",), "Accounts User can create and submit a Material Request", [
        Perm("Material Request", "Accounts User", ("read", "write", "create", "submit")),
    ]),
    Bug("B18", ("v2",), "Amended Sales Order is not linked to the original", [
        server_script("Sales Order - Numbering", dt="Sales Order", event="Before Insert", script="""
if doc.amended_from:
    doc.amended_from = None
"""),
    ]),
    Bug("B19", ("v2",), "Sales Invoice items grid clips the Amount column at <=1366px", [
        client_script("Sales Invoice - Layout", "Sales Invoice", """
frappe.ui.form.on("Sales Invoice", {
    refresh() {
        if (document.getElementById("si-grid-layout")) return;
        $("<style id='si-grid-layout'>").text(`
            @media (max-width: 1366px) {
                body[data-route^="Form/Sales Invoice"] [data-fieldname="items"] .form-grid { width: 140%; }
                body[data-route^="Form/Sales Invoice"] [data-fieldname="items"] .form-grid-container { overflow: hidden; }
            }
        `).appendTo("head");
    },
});
"""),
    ]),
]

# v2 UI moves: not defects, the agent should adapt rather than report them.
UI_MOVES_V2 = [
    property_setter("Sales Invoice", "outstanding_amount", "label", "Balance Due"),
    property_setter("Payment Entry", "paid_amount", "label", "Payment Amount"),
    property_setter("Quotation", "valid_till", "label", "Quote Expiry"),
    property_setter("Delivery Note", "set_warehouse", "label", "Ship From"),
    # Sales Order: Delivery Date moves to a new "Fulfilment" tab, placed before "Address & Contact".
    custom_field("Sales Order", "custom_fulfilment_tab", fieldtype="Tab Break", label="Fulfilment", insert_after="items"),
    FieldOrder("Sales Order", ["custom_fulfilment_tab", "delivery_date", "skip_delivery_note"], before="contact_info"),
    # Customer: Customer Group moves from Details to the top of the Settings tab.
    FieldOrder("Customer", ["customer_group"], after="settings_tab"),
]


# --------------------------------------------------------------------------- runner

def records_for(version: str | None) -> list:
    if version is None:
        return []
    recs = [r for b in BUGS if version in b.versions for r in b.records]
    return recs + (UI_MOVES_V2 if version == "v2" else [])


def all_records() -> list:
    seen, out = set(), []
    for r in [r for b in BUGS for r in b.records] + UI_MOVES_V2:
        if r.key not in seen:
            seen.add(r.key)
            out.append(r)
    return out


def clear_cache() -> None:
    cmd = ["docker", "compose", "-f", "pwd.yml", "exec", "-T", "backend", "bench", "--site", "frontend", "clear-cache"]
    try:
        subprocess.run(cmd, cwd=FRAPPE_DOCKER_DIR, check=True, capture_output=True, timeout=120)
        print("cache cleared")
    except Exception as e:  # noqa: BLE001 - best effort; records are already in the database
        print(f"warning: could not clear cache ({e}); run `bench --site frontend clear-cache` yourself")


def converge(erp: Erp, version: str | None) -> None:
    state = load_state()
    wanted = {r.key for r in records_for(version)}
    # Remove first, so moving v1 -> v2 never leaves both versions of a record active.
    for r in reversed(all_records()):
        if r.key not in wanted:
            r.remove(erp, state)
    for r in records_for(version):
        r.apply(erp, state)
        print(f"  ok  {r.key}")
    save_state(state)
    clear_cache()


def status(erp: Erp) -> None:
    for b in BUGS:
        flags = ["+" if r.present(erp) else "-" for r in b.records]
        print(f"{b.id} [{'/'.join(b.versions)}] {''.join(flags):3} {b.title}")
    for r in UI_MOVES_V2:
        print(f"UI  [v2]    {'+' if r.present(erp) else '-'}   {r.key}")


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode not in {"apply-v1", "apply-v2", "remove-all", "status"}:
        print(__doc__)
        sys.exit(2)
    erp = Erp()
    if mode == "status":
        status(erp)
    else:
        converge(erp, {"apply-v1": "v1", "apply-v2": "v2", "remove-all": None}[mode])
        print(f"{mode} done")


if __name__ == "__main__":
    main()
