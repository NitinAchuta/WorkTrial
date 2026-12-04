// Reproduces every reported number from the shipped data: scores the shipped runs against the shipped answer keys and
// hand triage (eval/ground-truth/), redraws the charts, rebuilds the run reports, and compares with eval/results/.
// No model calls. --replays also re-runs every finding's replay against the apps first (hours; resets the apps).
//   npx tsx harness/reproduce.ts [--replays]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { replays: { type: "boolean", default: false } } });
const OUT = "eval/reproduced";
const SETS = [
  { name: "v1", label: "ERPNext v1", runs: "runs/eval", target: "erpnext", key: "eval/ground-truth/erpnext" },
  { name: "v2", label: "ERPNext v2", runs: "runs/eval-v2", target: "erpnext", key: "eval/ground-truth/erpnext" },
  { name: "op", label: "OpenProject", runs: "runs/eval-op", target: "openproject", key: "eval/ground-truth/openproject" },
];
const METRICS = ["recall", "precision", "replay_share", "journey_milestones", "cost_usd", "cost_per_valid", "wall_s"] as const;

const tsx = (script: string, args: string[]) => {
  const r = spawnSync("npx", ["tsx", script, ...args], { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) throw new Error(`${script} failed (exit ${r.status})`);
};
type Groups = Record<string, Record<string, { mean: number | null } | unknown>>;
const groupsOf = (file: string): Groups => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).groups : {});

mkdirSync(OUT, { recursive: true });
let mismatches = 0;
for (const set of SETS) {
  console.log(`\n== ${set.label}: ${set.runs}`);
  const shippedReplays = `eval/results/replays-${set.name}.json`;
  let replays = shippedReplays;
  if (values.replays) {
    replays = `${OUT}/replays-${set.name}.json`;
    tsx("harness/validate-replays.ts", ["--target", set.target, "--runs", set.runs, "--out", replays]);
  }
  const score = `${OUT}/score-${set.name}.json`;
  tsx("harness/score.ts", ["--key", set.key, "--runs", set.runs, "--out", score, "--replays", replays]);
  tsx("harness/report.ts", [set.runs]);

  // Compare every group mean with the shipped score (replay share is expected to differ after --replays).
  const shipped = groupsOf(`eval/results/score-${set.name}.json`);
  const now = groupsOf(score);
  for (const [group, m] of Object.entries(shipped)) {
    for (const metric of METRICS) {
      const a = (m[metric] as { mean: number | null } | undefined)?.mean ?? null;
      const b = (now[group]?.[metric] as { mean: number | null } | undefined)?.mean ?? null;
      if (a !== b && !(a !== null && b !== null && Math.abs(a - b) < 1e-9)) {
        mismatches++;
        console.log(`   differs: ${group} ${metric}: shipped ${a}, reproduced ${b}`);
      }
    }
  }
  console.log(`   ${Object.keys(shipped).length ? "compared with" : "no shipped score yet at"} eval/results/score-${set.name}.json`);
}
tsx("harness/charts.ts", ["--score", `${OUT}/score-v1.json`, "--out", OUT]);

console.log(`\n== Done. Scores and charts in ${OUT}/; run viewers rebuilt in each run folder (runs/*/*/index.html).`);
console.log(
  mismatches
    ? `${mismatches} numbers differ from eval/results/ (listed above).${values.replays ? " Replays were re-run with the current replay code, so replay share can differ from the shipped one." : ""}`
    : "Every number matches the shipped results in eval/results/.",
);
