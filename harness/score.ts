// Scores evaluation runs from hand triage + answer key + replay results; writes per-run and per-group metrics (mean/min/max).
//   npm run score -- --key <folder> [--runs runs/eval] [--out eval/score.json]
// Groups are run names without the trailing _<n>: eval/cold_1, eval/cold_2 -> "cold".
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { activeIn, keyDir, loadBugs, triageFile, type Bug } from "./keydir.js";
import { findRuns, runIdOf, type Triage } from "./triage.js";
import type { ReplayRecord } from "./validate-replays.js";
import type { Coverage } from "./journeys.js";

export type RunScore = {
  run_id: string;
  group: string;
  config: string;
  snapshot: string;
  git_sha: string;
  findings: number;
  seeded_found: string[]; // bug ids only
  valid: number;
  valid_unseeded: number;
  false_positives: number;
  duplicates: number;
  recall: number | null;
  precision: number | null;
  replay_share: number | null; // findings whose replay exits 1 on the run's snapshot / all findings
  replay_validated: number;
  defect_specific_share: number | null; // seeded findings whose replay also exits 0 on clean / seeded findings checked
  journey_milestones: number | null; // share of J1-J3 milestones reached
  journeys_complete: number | null;
  cost_usd: number;
  cost_per_valid: number | null;
  wall_s: number;
};

export function scoreRun(runDir: string, bugs: Bug[], triage: Triage, replays: Record<string, ReplayRecord>): RunScore {
  const runId = runIdOf(runDir);
  const summary = JSON.parse(readFileSync(join(runDir, "summary.json"), "utf8"));
  const findings: { id: string }[] = existsSync(join(runDir, "findings.json")) ? JSON.parse(readFileSync(join(runDir, "findings.json"), "utf8")) : [];
  const active = bugs.filter((b) => activeIn(b, summary.snapshot));
  const ids = new Set(findings.map((f) => f.id));

  const seeded = new Set<string>();
  let unseeded = 0, fp = 0, dup = 0, seededFindings: string[] = [];
  for (const f of findings) {
    const v = triage.verdicts[f.id]?.verdict?.trim() ?? "";
    if (v.startsWith("seeded:")) {
      const bugId = v.slice("seeded:".length).trim();
      if (!bugs.some((b) => b.id === bugId)) throw new Error(`${runId} ${f.id}: unknown bug id "${bugId}"`);
      if (!active.some((b) => b.id === bugId)) throw new Error(`${runId} ${f.id}: bug ${bugId} is not active in snapshot ${summary.snapshot}`);
      seeded.add(bugId);
      seededFindings.push(f.id);
    } else if (v === "valid-unseeded") unseeded++;
    else if (v === "false-positive") fp++;
    else if (v.startsWith("duplicate-of:")) {
      if (!ids.has(v.slice("duplicate-of:".length).trim())) throw new Error(`${runId} ${f.id}: duplicate of an unknown finding`);
      dup++;
    } else throw new Error(`${runId} ${f.id}: missing or invalid verdict "${v}"`);
  }
  // Two findings of the same seeded bug: the second counts as a duplicate, not as extra recall.
  const seededDupes = seededFindings.length - seeded.size;
  const valid = seededFindings.length - seededDupes + unseeded;

  const rep = findings.map((f) => replays[`${runId}/${f.id}`]).filter((r): r is ReplayRecord => !!r);
  const cleanChecked = seededFindings.map((id) => replays[`${runId}/${id}`]).filter((r) => r?.clean);
  const journeys: Coverage | null = existsSync(join(runDir, "journeys.json")) ? JSON.parse(readFileSync(join(runDir, "journeys.json"), "utf8")).coverage : null;
  const milestones = journeys ? Object.values(journeys) : [];

  return {
    run_id: runId,
    group: basename(runId).replace(/_\d+$/, ""),
    config: summary.config ?? "agent",
    snapshot: summary.snapshot,
    git_sha: summary.git_sha ?? "unknown",
    findings: findings.length,
    seeded_found: [...seeded].sort(),
    valid,
    valid_unseeded: unseeded,
    false_positives: fp,
    duplicates: dup + seededDupes,
    recall: active.length ? seeded.size / active.length : null,
    precision: findings.length ? valid / findings.length : null,
    replay_share: rep.length === findings.length && findings.length ? rep.filter((r) => r.bugged.code === 1).length / findings.length : null,
    replay_validated: rep.length,
    defect_specific_share: cleanChecked.length ? cleanChecked.filter((r) => r!.bugged.code === 1 && r!.clean!.code === 0).length / cleanChecked.length : null,
    journey_milestones: journeys ? milestones.reduce((n, j) => n + j.reached.length, 0) / milestones.reduce((n, j) => n + j.total, 0) : null,
    journeys_complete: journeys ? milestones.filter((j) => j.complete).length : null,
    cost_usd: summary.spent_usd ?? 0,
    cost_per_valid: valid ? (summary.spent_usd ?? 0) / valid : null,
    wall_s: summary.elapsed_s ?? 0,
  };
}

const METRICS = ["recall", "precision", "replay_share", "defect_specific_share", "journey_milestones", "cost_usd", "cost_per_valid", "wall_s", "findings", "valid"] as const;

export function aggregate(runs: RunScore[]) {
  const groups: Record<string, Record<string, unknown>> = {};
  for (const g of [...new Set(runs.map((r) => r.group))]) {
    const rs = runs.filter((r) => r.group === g);
    const stats: Record<string, unknown> = { n: rs.length, config: rs[0].config, snapshots: [...new Set(rs.map((r) => r.snapshot))] };
    for (const m of METRICS) {
      const xs = rs.map((r) => r[m]).filter((x): x is number => typeof x === "number");
      stats[m] = xs.length ? { mean: round(xs.reduce((a, b) => a + b, 0) / xs.length), min: round(Math.min(...xs)), max: round(Math.max(...xs)), n: xs.length } : null;
    }
    groups[g] = stats;
  }
  return groups;
}

const round = (x: number) => Math.round(x * 10000) / 10000;

if (import.meta.main) {
  const { values } = parseArgs({ options: { key: { type: "string" }, runs: { type: "string", default: "runs/eval" }, out: { type: "string", default: "eval/score.json" }, replays: { type: "string", default: "eval/replays.json" } } });
  const dir = keyDir(values.key);
  const bugs = loadBugs(dir);
  const replays: Record<string, ReplayRecord> = existsSync(values.replays!) ? JSON.parse(readFileSync(values.replays!, "utf8")) : {};
  const scored: RunScore[] = [];
  const skipped: { run_id: string; reason: string }[] = [];
  for (const runDir of findRuns(values.runs!)) {
    const runId = runIdOf(runDir);
    const tf = triageFile(dir, runId);
    if (!existsSync(tf)) {
      skipped.push({ run_id: runId, reason: "no triage file (run npm run triage)" });
      continue;
    }
    try {
      scored.push(scoreRun(runDir, bugs, JSON.parse(readFileSync(tf, "utf8")), replays));
    } catch (e) {
      skipped.push({ run_id: runId, reason: (e as Error).message });
    }
  }
  mkdirSync("eval", { recursive: true });
  writeFileSync(values.out!, JSON.stringify({ scored_at: new Date().toISOString(), groups: aggregate(scored), runs: scored, skipped }, null, 2));
  console.log(`Scored ${scored.length} runs into ${values.out}.`);
  for (const s of skipped) console.log(`  skipped ${s.run_id}: ${s.reason}`);
  for (const [g, st] of Object.entries(aggregate(scored))) {
    const f = (m: string) => {
      const v = (st as any)[m];
      return v ? `${v.mean} [${v.min}-${v.max}]` : "n/a";
    };
    console.log(`  ${g.padEnd(10)} n=${st.n}  recall ${f("recall")}  precision ${f("precision")}  replay ${f("replay_share")}  cost $${f("cost_usd")}`);
  }
}
