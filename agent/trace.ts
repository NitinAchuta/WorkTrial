import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StableLocator } from "./browser.js";
import type { ReplayAction } from "./replay.js";

export type TraceStep = {
  run_id: string;
  step: number;
  ts: string;
  phase: string;
  intent: string;
  // locator: stable role + name for the element acted on (used by replays); null if it had none.
  action: { type: string; target: string | null; value: string | null; locator?: StableLocator | null; replay?: ReplayAction | null };
  observation: {
    url: string | null;
    status: number | null;
    screenshot: string | null;
    console_errors: string[];
    failed_requests: string[];
    // What the tool told the model after the action (page snapshot omitted).
    result: string | null;
    // Timing: action until the page went quiet; false settled = still loading when we stopped waiting.
    duration_ms?: number | null;
    settled?: boolean | null;
    slow_requests?: string[];
  };
  model_call: {
    model: string;
    input_tokens: number;
    cached_input_tokens: number;
    cache_write_tokens: number;
    output_tokens: number;
    cost_usd: number;
    latency_ms: number;
  };
  budget_remaining_usd: number;
  outcome: string;
  finding_ids: string[];
};

// One run = one folder: runs/<run_id>/{trace.jsonl, shots/NNN.png, summary.json}
export class Trace {
  readonly dir: string;
  readonly shotsDir: string;
  private readonly file: string;

  constructor(readonly runId: string, root = "runs") {
    this.dir = join(root, runId);
    this.shotsDir = join(this.dir, "shots");
    mkdirSync(this.shotsDir, { recursive: true });
    this.file = join(this.dir, "trace.jsonl");
    writeFileSync(this.file, "");
  }

  write(step: TraceStep) {
    appendFileSync(this.file, JSON.stringify(step) + "\n");
  }

  writeJson(name: string, data: unknown) {
    writeFileSync(join(this.dir, name), JSON.stringify(data, null, 2));
  }
}
