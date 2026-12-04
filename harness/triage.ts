// Creates or updates a hand-triage file per run in the answer-key folder (outside the repo); never overwrites verdicts.
//   npm run triage -- --key <folder> [--runs runs/eval]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { keyDir, triageFile } from "./keydir.js";

export const VERDICT_HELP = "verdict: seeded:<bug id> | valid-unseeded | false-positive | duplicate-of:<F-id>";
export type Triage = {
  _help: string;
  run_id: string;
  snapshot: string;
  verdicts: Record<string, { title: string; verdict: string; note: string }>;
};

// Every folder under root that contains a summary.json is a run.
export function findRuns(root: string): string[] {
  if (existsSync(join(root, "summary.json"))) return [root];
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => findRuns(join(root, d.name)));
}

export const runIdOf = (runDir: string) => relative("runs", runDir).replace(/\\/g, "/");

if (import.meta.main) {
  const { values } = parseArgs({ options: { key: { type: "string" }, runs: { type: "string", default: "runs/eval" } } });
  const dir = keyDir(values.key);
  const runs = findRuns(values.runs!);
  if (!runs.length) {
    console.error(`No runs found under ${resolve(values.runs!)}. Run this from the folder that holds the runs (e.g. the evaluation copy), or pass --runs.`);
    process.exit(1);
  }
  for (const runDir of runs) {
    const runId = runIdOf(runDir);
    const summary = JSON.parse(readFileSync(join(runDir, "summary.json"), "utf8"));
    const findings: { id: string; title: string }[] = existsSync(join(runDir, "findings.json"))
      ? JSON.parse(readFileSync(join(runDir, "findings.json"), "utf8"))
      : [];
    const file = triageFile(dir, runId);
    const triage: Triage = existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : { _help: VERDICT_HELP, run_id: runId, snapshot: summary.snapshot, verdicts: {} };
    let added = 0;
    for (const f of findings)
      if (!triage.verdicts[f.id]) {
        triage.verdicts[f.id] = { title: f.title, verdict: "", note: "" };
        added++;
      }
    writeFileSync(file, JSON.stringify(triage, null, 2));
    const open = Object.values(triage.verdicts).filter((v) => !v.verdict).length;
    console.log(`${runId}: ${findings.length} findings, ${added} new, ${open} awaiting a verdict -> ${file}`);
  }
}
