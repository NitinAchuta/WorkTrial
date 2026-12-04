// Re-runs the whole evaluation like the shipped one, into runs/rerun-<date>/ so the shipped runs stay untouched:
// ERPNext v1 (warm chain, cold, naive, crawler), ERPNext v2 (warm continues from v1's memory, cold), OpenProject
// (cold, and transfer starting from the generic lessons only), then every replay and every report.
// ~25 runs, about $60 and 6 hours. Resumable: run it again with the same --stamp to continue where it stopped.
//   npx tsx harness/full.ts [--stamp rerun-20261204] [--plans-only]   (--plans-only: write the plans, run nothing)
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { stamp: { type: "string" }, "plans-only": { type: "boolean", default: false } } });
const stamp = values.stamp ?? `rerun-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
const runsRoot = `runs/${stamp}`;
const planDir = `eval/${stamp}`; // plans and their progress files (eval/ is shared with the host)
const memory = `${runsRoot}-memory`; // the warm chain's memory (runs/ is shared with the host, so it survives)
mkdirSync(planDir, { recursive: true });

const tsx = (script: string, args: string[]) => {
  const r = spawnSync("npx", ["tsx", script, ...args], { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) throw new Error(`${script} ${args.join(" ")} failed (exit ${r.status})`);
};

type PlannedRun = { id: string; config: string; snapshot: string; target?: string; args?: string[] };
// The shipped plans, with run ids moved under runs/<stamp>/ and memory folders moved next to them.
function rewrite(plan: string, name: string): string {
  const runs: PlannedRun[] = JSON.parse(readFileSync(plan, "utf8")).runs;
  const out = runs.map((r) => {
    let args = [...(r.args ?? [])];
    const dir = args.indexOf("--memory-dir");
    if (dir >= 0) args[dir + 1] = `${runsRoot}-${args[dir + 1]}`; // transfer runs: their own seeded folders
    else if (args.includes("warm")) args = [...args, "--memory-dir", memory];
    return { ...r, id: `${stamp}/${name}/${r.id.split("/").pop()}`, args };
  });
  const file = join(planDir, `${name}.json`);
  writeFileSync(file, JSON.stringify({ runs: out }, null, 2));
  return file;
}

if (values["plans-only"]) {
  for (const [plan, name] of [["eval/plan.json", "v1"], ["eval/plan-v2.json", "v2"], ["eval/plan-op.json", "op"]]) console.log(rewrite(plan, name));
  process.exit(0);
}
console.log(`== Full evaluation into ${runsRoot}/ (plans and progress in ${planDir}/)`);
tsx("harness/eval.ts", ["--plan", rewrite("eval/plan.json", "v1")]);
tsx("harness/eval.ts", ["--plan", rewrite("eval/plan-v2.json", "v2")]);

// Transfer runs start from what generalises only: the warm chain's generic lessons, none of its ERPNext notes.
const opPlan = rewrite("eval/plan-op.json", "op");
for (const r of JSON.parse(readFileSync(opPlan, "utf8")).runs as PlannedRun[]) {
  const dir = r.args?.[r.args.indexOf("--memory-dir") + 1];
  if (!r.args?.includes("--memory-dir") || !dir || existsSync(join(dir, "generic.md"))) continue;
  mkdirSync(dir, { recursive: true });
  if (existsSync(join(memory, "generic.md"))) copyFileSync(join(memory, "generic.md"), join(dir, "generic.md"));
}
tsx("harness/eval.ts", ["--plan", opPlan]);

for (const [name, target] of [["v1", "erpnext"], ["v2", "erpnext"], ["op", "openproject"]] as const) {
  tsx("harness/validate-replays.ts", ["--target", target, "--runs", `${runsRoot}/${name}`, "--out", join(planDir, `replays-${name}.json`)]);
  tsx("harness/report.ts", [`${runsRoot}/${name}`]);
}
console.log(`\n== Done: runs in ${runsRoot}/ (open any run's index.html), replay results in ${planDir}/.
Recall and precision need a hand verdict on every new finding: npm run triage -- --key eval/ground-truth/erpnext --runs ${runsRoot}/v1
(and v2; OpenProject with eval/ground-truth/openproject), then npm run score with the same --key, --runs and --replays ${planDir}/replays-<set>.json.`);
