// End-of-run memory update: one model call proposes edits from the run's trace; code accepts only edits backed by real steps.
import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Finding } from "./findings.js";
import type { MemoryOp, MemoryStore } from "./memory.js";
import { costUsd } from "./pricing.js";

const MAX_DIGEST_STEPS = 200;
const MAX_OPS = 10;
const SUCCESS = new Set(["ok", "finding_opened", "finished", "finish_nudged"]);

const OpsSchema = z.object({
  ops: z
    .array(
      z.object({
        op: z.enum(["add", "verify", "contradict", "edit", "delete"]),
        file: z.enum(["generic", "app", "recheck"]),
        id: z.string().nullable().describe("Existing entry id (e.g. A03) for verify/contradict/edit/delete; null for add."),
        text: z.string().nullable().describe("The entry text for add/edit (max ~200 characters); null otherwise."),
        evidence_steps: z.array(z.number().int()).describe("Step numbers in this run's trace that show it."),
      }),
    )
    .max(MAX_OPS),
});

const SYSTEM = `You maintain the long-term memory of a QA testing agent that tests web apps through a browser.
After each run you propose small edits to its memory, based ONLY on what this run's trace shows.

Memory files:
- generic: testing heuristics and interaction techniques that would help on ANY web app (e.g. how autocomplete fields behave, re-reading totals after saving). No app names, URLs or labels.
- app: facts about THIS app that save time next run: where pages are, how to complete a journey step, quirks of its UI.
- recheck: the agent's own past findings. Only verify (it re-occurred), contradict (it was re-checked and no longer occurs) or delete them; new ones are added automatically.

Rules:
- Every add/verify/edit/contradict must cite the step numbers that show it. An add/verify/edit needs at least one cited step that succeeded.
- Prefer verify over add when an existing entry was confirmed. Contradict entries the trace shows to be wrong or out of date.
- Do not record defects in generic or app; defects live in recheck.
- Keep entries short, specific and actionable. Propose at most ${MAX_OPS} edits; propose none if nothing was learned.`;

export type ReflectResult = {
  ops: MemoryOp[];
  rejected: string[];
  usage: Awaited<ReturnType<typeof generateText>>["usage"] | null;
  cost_usd: number;
  latency_ms: number;
  model: string;
};

export async function reflect(opts: { modelId: string; store: MemoryStore; runId: string; traceFile: string; findings: Finding[] }): Promise<ReflectResult> {
  const { modelId, store, runId, traceFile, findings } = opts;
  const steps = readFileSync(traceFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const outcomes = new Map<number, string>(steps.map((s) => [s.step, s.outcome]));

  const digest = steps
    .slice(-MAX_DIGEST_STEPS)
    .map((s) => {
      const a = s.action;
      const what = [a.type, a.target, a.value ? `"${String(a.value).slice(0, 60)}"` : ""].filter(Boolean).join(" ");
      const result = s.observation?.result ? ` | ${String(s.observation.result).replace(/\s+/g, " ").slice(0, 160)}` : "";
      return `#${s.step} [${s.phase}] ${what} -> ${s.outcome} | ${String(s.intent).slice(0, 120)} | ${s.observation?.url ?? ""}${result}`;
    })
    .join("\n");
  const memoryListing = (["generic", "app", "recheck"] as const)
    .map((f) => `${f}:\n${store.entries[f].map((e) => `  [${e.id}] ${e.text} (hits ${e.hits}${e.stale ? `, stale since ${e.stale}` : ""})`).join("\n") || "  (empty)"}`)
    .join("\n");
  const findingList = findings.map((f) => `${f.id} [${f.severity}] ${f.title} (as ${f.account.role})`).join("\n") || "(none)";

  const started = Date.now();
  const result = await generateText({
    model: anthropic(modelId),
    system: SYSTEM,
    prompt: `Current memory:\n${memoryListing}\n\nFindings reported this run:\n${findingList}\n\nThis run's trace (one line per step):\n${digest}`,
    output: Output.object({ schema: OpsSchema }),
    maxOutputTokens: 4_000,
    providerOptions: { anthropic: { effort: "medium" } },
  });
  const latency_ms = Date.now() - started;

  const { ops, rejected } = validateOps(result.output.ops, outcomes, store, runId);
  ops.push(...recheckOps(findings, store, runId));
  return { ops, rejected, usage: result.usage, cost_usd: costUsd(modelId, result.usage), latency_ms, model: result.response.modelId ?? modelId };
}

export type ProposedOp = z.infer<typeof OpsSchema>["ops"][number];

// Accepts only edits backed by this run's trace: cited steps must exist, and add/verify/edit need one that succeeded.
export function validateOps(proposed: ProposedOp[], outcomes: Map<number, string>, store: MemoryStore, runId: string) {
  const ops: MemoryOp[] = [];
  const rejected: string[] = [];
  for (const p of proposed) {
    const label = `${p.op} ${p.file}${p.id ? ` ${p.id}` : ""}`;
    const cited = p.evidence_steps.filter((n) => outcomes.has(n));
    const succeeded = cited.filter((n) => SUCCESS.has(outcomes.get(n)!));
    const exists = !!store.find(p.file, p.id);
    let reason = "";
    if (p.op !== "delete" && !cited.length) reason = "cites no step from this run";
    else if (["add", "verify", "edit"].includes(p.op) && !succeeded.length) reason = "no cited step succeeded";
    else if (p.op !== "add" && !exists) reason = "unknown entry id";
    else if (["add", "edit"].includes(p.op) && !p.text?.trim()) reason = "missing text";
    else if (p.file === "recheck" && p.op === "add") reason = "recheck entries are added from findings, not by reflection";
    if (reason) {
      rejected.push(`${label}: ${reason}`);
      continue;
    }
    ops.push({ op: p.op, file: p.file, id: p.id, text: p.text, src: cited.length ? `${runId}#${(succeeded[0] ?? cited[0])}` : null });
  }
  return { ops, rejected };
}

// Past findings become (or re-confirm) recheck entries, without a model in the loop.
export function recheckOps(findings: Finding[], store: MemoryStore, runId: string): MemoryOp[] {
  const ops: MemoryOp[] = [];
  for (const f of findings) {
    const same = (f.recheck_id && store.find("recheck", f.recheck_id)) || store.entries.recheck.find((e) => sameTitle(e.text, f.title));
    if (same) ops.push({ op: "verify", file: "recheck", id: same.id, text: null, src: `${runId}#${f.reported_at_step}` });
    else
      ops.push({
        op: "add",
        file: "recheck",
        id: null,
        text: `${f.title} (as ${f.account.role}${f.url ? `, at ${f.url.split("?")[0]}` : ""})`,
        src: `${runId}#${f.reported_at_step}`,
      });
  }
  return ops;
}

const norm = (s: string) => s.toLowerCase().replace(/\(as .*$/, "").replace(/[^a-z0-9]+/g, " ").trim();
const sameTitle = (entryText: string, title: string) => norm(entryText) === norm(title);
