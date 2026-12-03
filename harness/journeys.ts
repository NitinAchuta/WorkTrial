// Journey coverage for ERPNext: counts each journey milestone's documents per role user before and after a run.
import { ACCOUNTS } from "../agent/config.js";
import { Erp } from "./erp.js";

type Milestone = { name: string; doctype: string; owner: keyof typeof ACCOUNTS; filters: Record<string, unknown> };

// Milestones of the brief's journeys J1-J3, as documents the role users create.
const JOURNEYS: Record<string, Milestone[]> = {
  J1: [
    { name: "quotation submitted", doctype: "Quotation", owner: "sales", filters: { docstatus: 1 } },
    { name: "sales order submitted", doctype: "Sales Order", owner: "sales", filters: { docstatus: 1 } },
    { name: "delivery submitted", doctype: "Delivery Note", owner: "stock", filters: { docstatus: 1, is_return: 0 } },
    { name: "invoice submitted", doctype: "Sales Invoice", owner: "accounts", filters: { docstatus: 1, is_return: 0 } },
    { name: "payment submitted", doctype: "Payment Entry", owner: "accounts", filters: { docstatus: 1 } },
  ],
  J2: [
    { name: "sales order cancelled", doctype: "Sales Order", owner: "sales", filters: { docstatus: 2 } },
    { name: "amended sales order submitted", doctype: "Sales Order", owner: "sales", filters: { docstatus: 1, amended_from: ["is", "set"] } },
  ],
  J3: [
    { name: "return delivery submitted", doctype: "Delivery Note", owner: "stock", filters: { docstatus: 1, is_return: 1 } },
    { name: "credit note submitted", doctype: "Sales Invoice", owner: "accounts", filters: { docstatus: 1, is_return: 1 } },
  ],
};

export type Counts = Record<string, number>;
export type Coverage = Record<string, { reached: string[]; total: number; complete: boolean }>;

const key = (j: string, m: Milestone) => `${j}: ${m.name}`;

export async function countMilestones(): Promise<Counts> {
  const admin = await Erp.login("Administrator", process.env.ERP_ADMIN_PASSWORD ?? "admin");
  const counts: Counts = {};
  for (const [j, milestones] of Object.entries(JOURNEYS))
    for (const m of milestones)
      counts[key(j, m)] = (await admin.list(m.doctype, { ...m.filters, owner: ACCOUNTS[m.owner].user })).length;
  return counts;
}

// A milestone is reached when the run created at least one new matching document.
export function coverage(before: Counts, after: Counts): Coverage {
  const out: Coverage = {};
  for (const [j, milestones] of Object.entries(JOURNEYS)) {
    const reached = milestones.filter((m) => (after[key(j, m)] ?? 0) > (before[key(j, m)] ?? 0)).map((m) => m.name);
    out[j] = { reached, total: milestones.length, complete: reached.length === milestones.length };
  }
  return out;
}
