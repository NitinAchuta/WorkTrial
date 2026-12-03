// Runs an evaluation plan unattended: for each run, reset the target app, run the agent, record journey coverage. Resumable.
//   npm run eval -- --plan eval/plan.json [--dry-run]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { countMilestones, coverage } from "./journeys.js";

// target defaults to erpnext. Journey milestones are counted from ERPNext's database, so only for that target.
type PlannedRun = { id: string; config: "agent" | "naive" | "crawler"; snapshot: string; target?: "erpnext" | "openproject"; args?: string[] };
const OPENPROJECT_DIR = resolve(process.env.OPENPROJECT_DIR ?? "../../OpenProject");
type RunState = { status: "pending" | "running" | "done" | "failed"; attempts: number; exit_code?: number | null; finished_at?: string };

const { values } = parseArgs({ options: { plan: { type: "string", default: "eval/plan.json" }, "dry-run": { type: "boolean", default: false } } });
const plan: { runs: PlannedRun[] } = JSON.parse(readFileSync(values.plan!, "utf8"));
// Progress is kept per plan (eval/plan.json -> eval/plan.state.json), so different plans never mix.
const stateFile = values.plan!.replace(/\.json$/, "") + ".state.json";
const state: Record<string, RunState> = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));

const ids = plan.runs.map((r) => r.id);
if (new Set(ids).size !== ids.length) throw new Error("Run ids in the plan must be unique");

const todo = plan.runs.filter((r) => state[r.id]?.status !== "done");
console.log(`${plan.runs.length} runs in plan, ${todo.length} to do.`);
if (values["dry-run"]) {
  for (const r of todo) console.log(`  ${r.id}: config=${r.config} snapshot=${r.snapshot} ${(r.args ?? []).join(" ")} [${state[r.id]?.status ?? "pending"}]`);
  process.exit(0);
}

const sh = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });

for (const run of todo) {
  // A run left "running" was interrupted; its partial output is replaced.
  const retry = state[run.id]?.status === "running" || state[run.id]?.status === "failed";
  state[run.id] = { status: "running", attempts: (state[run.id]?.attempts ?? 0) + 1 };
  save();
  console.log(`\n=== ${run.id} (${run.config}, ${run.snapshot}) attempt ${state[run.id].attempts}`);

  const target = run.target ?? "erpnext";
  const reset =
    target === "erpnext"
      ? sh("npx", ["tsx", "harness/reset.ts", "--snapshot", run.snapshot])
      : spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "snapshot.ps1", "-Restore", run.snapshot], { stdio: "inherit", cwd: OPENPROJECT_DIR });
  if (reset.status !== 0) {
    state[run.id] = { ...state[run.id], status: "failed", exit_code: reset.status };
    save();
    throw new Error(`Reset to ${run.snapshot} failed; stopping so later runs don't start from the wrong state.`);
  }

  console.log(`Counting journey milestones, then starting the ${run.config === "crawler" ? "crawler" : "agent"}...`);
  const before = target === "erpnext" ? await countMilestones() : null;
  const common = ["--run-id", run.id, "--snapshot", run.snapshot, "--target", target, ...(retry ? ["--overwrite"] : []), ...(run.args ?? [])];
  const agent =
    run.config === "crawler"
      ? sh("npx", ["tsx", "baselines/crawler.ts", ...common])
      : sh("npx", ["tsx", "agent/run.ts", "--config", run.config, ...common]);
  const after = before ? await countMilestones() : null;

  const runDir = join("runs", run.id);
  if (before && after && existsSync(runDir)) writeFileSync(join(runDir, "journeys.json"), JSON.stringify({ before, after, coverage: coverage(before, after) }, null, 2));
  state[run.id] = { ...state[run.id], status: agent.status === 0 ? "done" : "failed", exit_code: agent.status, finished_at: new Date().toISOString() };
  save();
}
console.log("\nPlan finished. Next: npm run validate-replays, fill in triage, npm run score.");
