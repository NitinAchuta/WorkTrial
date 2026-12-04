// Runs every finding's replay on the snapshot its run used (and optionally on "clean"), caching results in eval/replays.json.
// A short replay that breaks is retried as the full multi-role history on a freshly reset app.
//   npm run validate-replays -- [--runs runs/eval] [--clean-check] [--force]
import { TARGET_NAME } from "../agent/config.js";
import { resetTarget } from "./reset-target.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runReplay, type ReplayResult, type ReplaySpec } from "../agent/replay.js";
import { findRuns, runIdOf } from "./triage.js";

const RESET_EVERY = 15; // replays create records; reset regularly so earlier replays don't change later ones

export type ReplayRecord = { spec_hash: string; snapshot: string; bugged: ReplayResult; clean?: ReplayResult };

const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "runs/eval" },
    out: { type: "string", default: "eval/replays.json" },
    "clean-check": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    target: { type: "string", default: "erpnext" }, // read by agent/config.ts
  },
});
mkdirSync("eval", { recursive: true });
const cache: Record<string, ReplayRecord> = existsSync(values.out!) ? JSON.parse(readFileSync(values.out!, "utf8")) : {};
const save = () => writeFileSync(values.out!, JSON.stringify(cache, null, 2));

// Collect replays: key "<run id>/<finding id>".
type Job = { key: string; snapshot: string; spec: ReplaySpec; hash: string };
const jobs: Job[] = [];
for (const runDir of findRuns(values.runs!)) {
  const snapshot: string = JSON.parse(readFileSync(join(runDir, "summary.json"), "utf8")).snapshot;
  const replayDir = join(runDir, "replays");
  if (!existsSync(replayDir)) continue;
  for (const file of readdirSync(replayDir).filter((f) => f.endsWith(".json"))) {
    const text = readFileSync(join(replayDir, file), "utf8");
    const spec: ReplaySpec = JSON.parse(text);
    jobs.push({ key: `${runIdOf(runDir)}/${spec.finding_id}`, snapshot, spec, hash: createHash("sha256").update(text).digest("hex").slice(0, 16) });
  }
}

// Resets the app this process validates (--target); replays of another app's runs fail fast in runReplay.
const reset = (snapshot: string) => {
  if (resetTarget(TARGET_NAME, snapshot) !== 0) throw new Error(`Reset of ${TARGET_NAME} to ${snapshot} failed`);
};

async function pass(label: "bugged" | "clean", snapshotOf: (j: Job) => string, needed: (j: Job) => boolean) {
  const todo = jobs.filter(needed);
  const bySnapshot = new Map<string, Job[]>();
  for (const j of todo) bySnapshot.set(snapshotOf(j), [...(bySnapshot.get(snapshotOf(j)) ?? []), j]);
  for (const [snapshot, group] of bySnapshot) {
    for (const [i, job] of group.entries()) {
      if (i % RESET_EVERY === 0) reset(snapshot);
      let result = await runReplay(job.spec);
      // The short replay can't rebuild what other roles made first; the full multi-role history can, on a fresh app.
      if (result.code === 2 && job.spec.full_steps?.length) {
        const short = result.detail;
        reset(snapshot);
        result = await runReplay(job.spec, { full: true });
        result = { ...result, detail: `full replay (${job.spec.full_steps.length} steps): ${result.detail} [short replay: ${short}]` };
        reset(snapshot); // the full replay made records; don't let them leak into the next replay
      }
      const prev = cache[job.key];
      cache[job.key] =
        label === "bugged"
          ? { spec_hash: job.hash, snapshot: job.snapshot, bugged: result }
          : { ...prev!, clean: result };
      save();
      console.log(`[${label} ${snapshot}] ${job.key}: exit ${result.code} ${result.detail}`);
    }
  }
}

const fresh = (j: Job) => cache[j.key]?.spec_hash === j.hash && !values.force;
console.log(`${jobs.length} replays found; ${jobs.filter((j) => !fresh(j)).length} need running on their run's snapshot.`);
await pass("bugged", (j) => j.snapshot, (j) => !fresh(j));
if (values["clean-check"]) await pass("clean", () => "clean", (j) => !cache[j.key]?.clean || !fresh(j));
console.log(`Done. Results in ${values.out}.`);
