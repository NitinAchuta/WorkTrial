// Scoring harness: answer-key parsing, the outside-the-repo guard, and the metrics computed from triage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keyDir, loadBugs, parseMarkdownKey } from "../harness/keydir.js";
import { aggregate, scoreRun } from "../harness/score.js";
import { tempDir } from "./fake-app.js";

const TABLE = `| ID | v1 | v2 | Title | Category | Severity | Brief anchor |
|---|---|---|---|---|---|---|
| B01 | x | x | fake | data | major | J1 |
| B02 | x |   | fake | perm | minor | Rule 6 |
| **B03** |  | X | fake | copy | critical | J3 |`;

test("reads only ID and snapshot columns from a Markdown key", () => {
  assert.deepEqual(parseMarkdownKey(TABLE, "k.md"), [
    { id: "B01", snapshots: ["v1", "v2"] },
    { id: "B02", snapshots: ["v1"] },
    { id: "B03", snapshots: ["v2"] },
  ]);
  assert.throws(() => parseMarkdownKey(TABLE.replace("| B02 | x |   |", "| B02 | x | ? |"), "k.md"), /bug B02 has "\?" in column v2/);
});

test("refuses an answer-key folder inside the repo, accepts one outside", () => {
  assert.throws(() => keyDir("eval"), /must live outside the repo/);
  const outside = tempDir("key");
  writeFileSync(join(outside, "answer-key.md"), TABLE);
  assert.equal(loadBugs(keyDir(outside)).length, 3);
  // The only folder allowed inside the repo is the shipped ground truth, and the agent's image leaves it out.
  assert.doesNotThrow(() => keyDir("eval/ground-truth/erpnext"));
  assert.throws(() => keyDir("eval/ground-truth-copy"), /must live outside the repo/);
  assert.ok(readFileSync(".dockerignore", "utf8").split(/\r?\n/).includes("eval/ground-truth"), "the agent image excludes the answer keys");
});

test("computes recall, precision, duplicates, replay share and journeys from triage", () => {
  const runDir = join("runs", "dev", "_test_score", "cold_1");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "summary.json"), JSON.stringify({ config: "agent", snapshot: "v1", spent_usd: 2, elapsed_s: 600, git_sha: "abc" }));
  writeFileSync(join(runDir, "findings.json"), JSON.stringify(["F-001", "F-002", "F-003", "F-004"].map((id) => ({ id, title: id }))));
  writeFileSync(
    join(runDir, "journeys.json"),
    JSON.stringify({ coverage: { J1: { reached: ["a", "b", "c", "d", "e"], total: 5, complete: true }, J2: { reached: [], total: 2, complete: false }, J3: { reached: [], total: 2, complete: false } } }),
  );
  const bugs = parseMarkdownKey(TABLE, "k.md")!;
  const triage = {
    _help: "",
    run_id: "dev/_test_score/cold_1",
    snapshot: "v1",
    verdicts: {
      "F-001": { title: "", verdict: "seeded:B01", note: "" },
      "F-002": { title: "", verdict: "seeded:B01", note: "" }, // second hit of the same bug = duplicate
      "F-003": { title: "", verdict: "false-positive", note: "" },
      "F-004": { title: "", verdict: "valid-unseeded", note: "" },
    },
  };
  const r = (code: 0 | 1 | 2) => ({ code, detail: "" });
  const replays = {
    "dev/_test_score/cold_1/F-001": { spec_hash: "x", snapshot: "v1", bugged: r(1), clean: r(0) },
    "dev/_test_score/cold_1/F-002": { spec_hash: "x", snapshot: "v1", bugged: r(2) },
    "dev/_test_score/cold_1/F-003": { spec_hash: "x", snapshot: "v1", bugged: r(0) },
    "dev/_test_score/cold_1/F-004": { spec_hash: "x", snapshot: "v1", bugged: r(1) },
  };
  const s = scoreRun(runDir, bugs, triage, replays);
  assert.deepEqual(s.seeded_found, ["B01"]);
  assert.equal(s.recall, 0.5); // B01 of the two v1 bugs (B01, B02)
  assert.equal(s.valid, 2); // B01 once + one valid-unseeded
  assert.equal(s.duplicates, 1);
  assert.equal(s.false_positives, 1);
  assert.equal(s.precision, 0.5);
  assert.equal(s.replay_share, 0.5);
  assert.equal(s.defect_specific_share, 1);
  assert.equal(s.journey_milestones!.toFixed(3), (5 / 9).toFixed(3));
  assert.equal(s.cost_per_valid, 1);
  assert.equal(s.group, "cold");

  const g = aggregate([s, { ...s, run_id: "x/cold_2", recall: 1 }]) as any;
  assert.deepEqual(g.cold.recall, { mean: 0.75, min: 0.5, max: 1, n: 2 });

  assert.throws(() => scoreRun(runDir, bugs, { ...triage, verdicts: { ...triage.verdicts, "F-003": { title: "", verdict: "", note: "" } } }, replays), /missing or invalid verdict/);
  assert.throws(() => scoreRun(runDir, bugs, { ...triage, verdicts: { ...triage.verdicts, "F-003": { title: "", verdict: "seeded:B03", note: "" } } }, replays), /not active in snapshot v1/);
});
