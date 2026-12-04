// Adds multi-role full_steps to replays recorded before they existed, rebuilt from each run's trace (no model calls).
//   npx tsx harness/rebuild-replays.ts --runs runs/eval-v2 [--force]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { ReplayAction, ReplaySpec } from "../agent/replay.js";
import { fullSteps, type RecordedAction } from "../agent/tools.js";
import type { TraceStep } from "../agent/trace.js";
import { findRuns } from "./triage.js";

// Turns trace steps back into the actions the run recorded. Traces from before replays were stored in them lack
// press_enter for typing; it is taken from the run's existing replays where the same field and text appear.
export function actionsFromTrace(steps: TraceStep[], known: ReplayAction[] = []): RecordedAction[] {
  const enter = new Map<string, boolean>();
  for (const k of known) if (k.type === "type") enter.set(JSON.stringify([k.locator, k.text]), k.press_enter);
  const out: RecordedAction[] = [];
  let role: string | null = null;
  for (const s of steps) {
    const a = s.action;
    const ok = s.outcome === "ok";
    if (a.type === "login") {
      if (ok) role = a.target;
      out.push({ step: s.step, role: a.target, ok, login: true, action: null });
      continue;
    }
    if (a.type === "switch_role") {
      if (ok) role = a.target;
      continue;
    }
    const action = a.replay !== undefined ? a.replay : rebuild(a);
    if (action === undefined) continue; // not a page action (snapshot, finish, report_finding, ...)
    out.push({ step: s.step, role, ok, login: false, action });
  }
  return out;

  function rebuild(a: TraceStep["action"]): ReplayAction | null | undefined {
    const l = a.locator ?? null;
    switch (a.type) {
      case "navigate":
        return a.target ? { type: "navigate", path: a.target } : null;
      case "click":
        return l && { type: "click", locator: l, times: Number(a.value?.match(/^x(\d)$/)?.[1] ?? 1) };
      case "type":
        return l && { type: "type", locator: l, text: a.value ?? "", press_enter: enter.get(JSON.stringify([l, a.value ?? ""])) ?? false };
      case "select":
        return l && { type: "select", locator: l, option: a.value ?? "" };
      case "press_key":
        return a.value ? { type: "press_key", key: a.value } : null;
      case "go_back":
        return { type: "go_back" };
      case "reload":
        return { type: "reload" };
      case "new_tab":
        return { type: "new_tab", path: a.target };
      case "switch_tab":
        return { type: "switch_tab", tab: Number(a.target) };
      default:
        return undefined;
    }
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { runs: { type: "string", default: "runs/eval" }, force: { type: "boolean", default: false } } });
  for (const runDir of findRuns(values.runs!)) {
    const replayDir = join(runDir, "replays");
    if (!existsSync(replayDir)) continue;
    const files = readdirSync(replayDir).filter((f) => f.endsWith(".json"));
    const specs = files.map((f) => JSON.parse(readFileSync(join(replayDir, f), "utf8")) as ReplaySpec);
    const steps = readFileSync(join(runDir, "trace.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as TraceStep);
    const actions = actionsFromTrace(steps, specs.flatMap((s) => [...s.steps, ...s.fallback_steps]));
    const findings: { id: string; reported_at_step: number }[] = JSON.parse(readFileSync(join(runDir, "findings.json"), "utf8"));
    let added = 0;
    for (const [k, spec] of specs.entries()) {
      if (spec.full_steps?.length && !values.force) continue;
      const at = findings.find((f) => f.id === spec.finding_id)?.reported_at_step;
      if (!at) continue;
      spec.full_steps = fullSteps(actions, spec.role, at);
      writeFileSync(join(replayDir, files[k]), JSON.stringify(spec, null, 2));
      added++;
    }
    console.log(`${runDir}: full_steps added to ${added} of ${specs.length} replays`);
  }
}
