// Memory: only trace-backed edits are accepted; stale notes expire; past findings are confirmed, not duplicated; caps hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore, cloneStore, diffMemory } from "../agent/memory.js";
import { recheckOps, validateOps, type ProposedOp } from "../agent/reflect.js";
import { tempDir } from "./fake-app.js";

const op = (o: Partial<ProposedOp>): ProposedOp => ({ op: "add", file: "app", id: null, text: null, evidence_steps: [], ...o });
const finding = (title: string, step: number) => ({ id: "F-001", title, account: { role: "sales" }, url: "/list", reported_at_step: step, recheck_id: null }) as any;
const outcomes = (o: Record<number, string>) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));

function run(dir: string, runId: string, steps: Record<number, string>, proposed: ProposedOp[], findings: any[] = []) {
  const store = new MemoryStore(dir, "app1"); // re-read from disk each run, like a real run
  const before = cloneStore(store);
  const { ops, rejected } = validateOps(proposed, outcomes(steps), store, runId);
  ops.push(...recheckOps(findings, store, runId));
  const stats = store.apply(ops, runId);
  store.save();
  return { store, stats, rejected, diff: diffMemory(before, store) };
}

test("edits without real, successful evidence are rejected with a reason", () => {
  const { rejected, stats } = run(tempDir("mem-reject"), "r1", { 1: "ok", 2: "action_error" }, [
    op({ file: "generic", text: "Click autocomplete options to select them.", evidence_steps: [1] }),
    op({ text: "Only a failed step backs this.", evidence_steps: [2] }),
    op({ text: "Invented.", evidence_steps: [99] }),
    op({ op: "verify", id: "A99", evidence_steps: [1] }),
    op({ file: "recheck", text: "sneaky defect", evidence_steps: [1] }),
  ]);
  assert.equal(stats.added, 1);
  assert.deepEqual(rejected.map((r) => r.split(": ")[1]), [
    "no cited step succeeded",
    "cites no step from this run",
    "unknown entry id",
    "recheck entries are added from findings, not by reflection",
  ]);
});

test("verified notes gain hits, contradicted notes go stale and then expire, findings re-confirm", () => {
  const dir = tempDir("mem-life");
  run(dir, "r1", { 1: "ok", 3: "ok" }, [
    op({ file: "generic", text: "Re-read totals after saving.", evidence_steps: [3] }),
    op({ text: "The order list is at /orders.", evidence_steps: [1] }),
  ], [finding("Order list throws JS error", 3)]);
  const r2 = run(dir, "r2", { 1: "ok", 2: "ok" }, [
    op({ op: "verify", file: "generic", id: "G01", evidence_steps: [1] }),
    op({ op: "contradict", id: "A01", evidence_steps: [2] }),
  ], [finding("Order list throws JS error", 2)]);
  assert.equal(r2.store.find("generic", "G01")!.hits, 2);
  assert.equal(r2.store.find("app", "A01")!.stale, "r2");
  assert.equal(r2.store.entries.recheck.length, 1, "same defect is confirmed, not added twice");
  assert.equal(r2.store.find("recheck", "R01")!.hits, 2);

  const r3 = run(dir, "r3", { 1: "ok" }, []);
  assert.equal(r3.stats.expired, 1);
  assert.equal(r3.store.find("app", "A01"), undefined);
  assert.match(r3.diff, /- \[A01\] The order list is at \/orders\./);
});

test("files are one readable line per entry and survive a reload", () => {
  const dir = tempDir("mem-files");
  run(dir, "r1", { 1: "ok" }, [op({ file: "generic", text: "Check console after each save.", evidence_steps: [1] })]);
  assert.match(readFileSync(join(dir, "generic.md"), "utf8"), /^- \[G01\] Check console after each save\. \{src:r1#1 verified:r1 hits:1\}$/m);
  const rendered = new MemoryStore(dir, "app1").render();
  assert.match(rendered, /verify a note before relying on it/);
  assert.ok(!rendered.includes("{src:"), "bookkeeping is not shown to the agent");
});

test("line caps hold and well-confirmed entries survive eviction", () => {
  const dir = tempDir("mem-caps");
  run(dir, "r1", { 1: "ok" }, [op({ file: "generic", text: "Keeper.", evidence_steps: [1] })]);
  run(dir, "r2", { 1: "ok" }, [op({ op: "verify", file: "generic", id: "G01", evidence_steps: [1] })]);
  const many = Array.from({ length: 45 }, (_, i) => op({ file: "generic", text: `Heuristic ${i}`, evidence_steps: [1] }));
  const s = new MemoryStore(dir, "app1");
  s.apply(validateOps(many, outcomes({ 1: "ok" }), s, "r3").ops, "r3");
  assert.equal(s.entries.generic.length, 40);
  assert.ok(s.find("generic", "G01"));
});
