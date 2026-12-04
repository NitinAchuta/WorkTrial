// The one-command run: reset the app, run the agent once, write the run viewer and the QA summary.
//   npx tsx harness/demo.ts [--target erpnext|openproject] [--snapshot v1] [--memory cold|warm] [--budget 5.00] [--minutes 25]
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { countMilestones, coverage } from "./journeys.js";
import { buildReport } from "./report.js";
import { resetTarget } from "./reset-target.js";

const { values } = parseArgs({
  options: {
    target: { type: "string", default: "erpnext" },
    snapshot: { type: "string", default: "v1" },
    memory: { type: "string", default: "cold" },
    budget: { type: "string", default: "5.00" },
    minutes: { type: "string", default: "25" },
  },
});
const target = values.target!;
const runId = `demo/${target}_${values.snapshot}_${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}`;

console.log(`\n== Resetting ${target} to snapshot "${values.snapshot}"`);
if (resetTarget(target, values.snapshot!) !== 0) throw new Error(`Reset of ${target} failed`);

// Journey milestones are counted from ERPNext's database (harness only; the agent never sees it).
const before = target === "erpnext" ? await countMilestones() : null;
console.log(`\n== Running the agent (budget $${values.budget}, ${values.minutes} min cap): ${runId}`);
const run = spawnSync(
  "npx",
  ["tsx", "agent/run.ts", "--target", target, "--run-id", runId, "--snapshot", values.snapshot!, "--memory", values.memory!, "--budget", values.budget!, "--minutes", values.minutes!],
  { stdio: "inherit", shell: process.platform === "win32" },
);
const runDir = join("runs", runId);
if (!existsSync(join(runDir, "summary.json"))) throw new Error(`The agent run failed (exit ${run.status}); see the output above.`);
if (before) {
  const after = await countMilestones();
  writeFileSync(join(runDir, "journeys.json"), JSON.stringify({ before, after, coverage: coverage(before, after) }, null, 2));
}

buildReport(runDir);
console.log(`\n== Done. Open these in a browser (the runs/ folder is shared with your machine):
   ${join(runDir, "summary.html")}   one-page summary for a QA lead
   ${join(runDir, "index.html")}     run viewer: findings, coverage, cost, every step with its screenshot
   Findings: ${join(runDir, "findings.json")}   replays: ${join(runDir, "replays")}`);
process.exit(run.status ?? 1);
