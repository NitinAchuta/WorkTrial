// Defines a finding (the spec's findings format) and stores a run's findings in runs/<id>/findings.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TARGET_NAME } from "./config.js";
import type { ReplaySpec } from "./replay.js";

export const SEVERITIES = ["critical", "major", "minor", "cosmetic"] as const;
export const CATEGORIES = [
  "functional",
  "data",
  "console_network",
  "dead_end",
  "copy",
  "accessibility",
  "layout",
  "performance",
  "security",
] as const;

export type Finding = {
  id: string;
  title: string;
  severity: (typeof SEVERITIES)[number];
  category: (typeof CATEGORIES)[number];
  account: { role: string; user: string };
  steps: string[]; // numbered from a fresh login, in order
  expected: string;
  actual: string;
  confidence: number; // 0-1, the agent's own estimate
  evidence: {
    trace_steps: number[];
    screenshots: string[];
    console_errors: string[];
    failed_requests: string[];
  };
  url: string | null;
  reported_at_step: number;
  recheck_id: string | null; // memory re-check entry this finding re-confirms (regression), if any
  replay_script: string | null; // command that runs the finding's replay (see agent/replay.ts)
};

export class FindingStore {
  readonly findings: Finding[] = [];
  private readonly file: string;

  constructor(private readonly runDir: string) {
    this.file = join(runDir, "findings.json");
    this.save();
  }

  // A normalised title match is treated as the same defect, so the agent can't file it twice.
  duplicateOf(title: string): Finding | undefined {
    const key = normalise(title);
    return this.findings.find((f) => normalise(f.title) === key);
  }

  add(finding: Omit<Finding, "id" | "replay_script">): Finding {
    const full: Finding = { id: `F-${String(this.findings.length + 1).padStart(3, "0")}`, ...finding, replay_script: null };
    this.findings.push(full);
    this.save(); // written on every add, so a budget stop never loses findings
    return full;
  }

  // Writes runs/<id>/replays/<finding>.json and records the command that runs it.
  attachReplay(finding: Finding, spec: ReplaySpec) {
    const dir = join(this.runDir, "replays");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${finding.id}.json`);
    writeFileSync(file, JSON.stringify(spec, null, 2));
    finding.replay_script = `npm run replay -- ${file.replace(/\\/g, "/")}${TARGET_NAME === "erpnext" ? "" : ` --target ${TARGET_NAME}`}`;
    this.save();
  }

  summary() {
    return this.findings.map((f) => `${f.id} [${f.severity}] ${f.title}`);
  }

  private save() {
    writeFileSync(this.file, JSON.stringify(this.findings, null, 2));
  }
}

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
