import { generateText, type ModelMessage } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { parseArgs } from "node:util";
import { MODEL_ID } from "./config.js";
import { BrowserSessions } from "./browser.js";
import { costUsd, tokenBreakdown } from "./pricing.js";
import { Trace } from "./trace.js";
import { FinishGate, StepRecorder, buildTools } from "./tools.js";
import { FindingStore } from "./findings.js";
import { MemoryStore, cloneStore, diffMemory } from "./memory.js";
import { reflect } from "./reflect.js";

const { values: args } = parseArgs({
  options: {
    "run-id": { type: "string" },
    // agent = our agent (brief + QA instructions); naive = the spec's baseline: same model,
    // tools, budget and caps, but only the prompt "test this app and report bugs".
    config: { type: "string", default: "agent" },
    target: { type: "string", default: "erpnext" },
    // Which database snapshot the app was reset to (recorded for scoring; reset is done by the harness).
    snapshot: { type: "string", default: "unknown" },
    budget: { type: "string", default: "5.00" },
    minutes: { type: "string", default: "25" },
    "max-steps": { type: "string", default: "150" },
    task: { type: "string" },
    headed: { type: "boolean", default: false },
    overwrite: { type: "boolean", default: false },
    // cold = no memory read or written (default, so test runs never touch evaluation memory);
    // warm = read memory before the run and update it after. The naive baseline never uses memory.
    memory: { type: "string", default: "cold" },
    // Model and effort can be varied per run (Phase 2 experiments); every run records what it used.
    model: { type: "string" },
    effort: { type: "string", default: "high" },
    "memory-dir": { type: "string", default: "memory" },
  },
});

const runId = args["run-id"] ?? `run_${new Date().toISOString().replace(/[:.]/g, "-")}`;
// Never silently replace a past run: its trace may be evidence for a reported number.
const runDir = join("runs", runId);
if (existsSync(runDir)) {
  if (!args.overwrite) {
    console.error(`Run ${runId} already exists (${runDir}). Pick a new --run-id, or pass --overwrite to replace it.`);
    process.exit(1);
  }
  rmSync(runDir, { recursive: true, force: true });
}
const BUDGET_USD = Number(args.budget);
const RESERVE_USD = BUDGET_USD * 0.05; // kept back so a stop never overshoots the budget
const TIME_CAP_MS = Number(args.minutes) * 60_000;
const MAX_STEPS = Number(args["max-steps"]);
const CONFIG = args.config;
if (CONFIG !== "agent" && CONFIG !== "naive") throw new Error(`--config must be "agent" or "naive", got "${CONFIG}"`);
if (args.target !== "erpnext") throw new Error(`Only --target erpnext is set up so far`);
if (CONFIG === "naive" && args.task) throw new Error("The naive baseline always uses the spec's single prompt; --task is not allowed");
if (args.memory !== "cold" && args.memory !== "warm") throw new Error(`--memory must be "cold" or "warm", got "${args.memory}"`);
if (CONFIG === "naive" && args.memory === "warm") throw new Error("The naive baseline retains nothing; --memory warm is not allowed");
const MEMORY_MODE = CONFIG === "naive" ? "none" : args.memory;
const memory = MEMORY_MODE === "warm" ? new MemoryStore(args["memory-dir"]!, args.target!) : null;
const memoryBefore = memory ? cloneStore(memory) : null;

const MODEL = args.model ?? MODEL_ID;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const EFFORT = args.effort as (typeof EFFORTS)[number];
if (!EFFORTS.includes(EFFORT)) throw new Error(`--effort must be one of ${EFFORTS.join(", ")}`);

const NAIVE_PROMPT = "test this app and report bugs";
const TASK =
  CONFIG === "naive"
    ? NAIVE_PROMPT
    : (args.task ??
      "Find as many real defects in this application as you can. Use the key journeys in the product brief as your guide to what matters: work through each one as the roles shown, and look for defects along the way and around them (wrong inputs, permissions, edge cases, what real users do). Call finish only when you have worked through every journey and have nothing left worth trying, with a summary of what you tested and what you would test next.");

const brief = readFileSync("target/brief.md", "utf8");
// Key journey ids (e.g. J1, J2, J3) read from the brief; finish asks for the status of each (D7).
// The naive baseline gets no brief, so it has no journeys to account for.
const JOURNEYS = CONFIG === "agent" ? [...new Set([...brief.matchAll(/\*\*(J\d+)\./g)].map((m) => m[1]))] : [];
// Mechanics of the tools (refs, snapshots, cleared history) live in the tool descriptions,
// so the naive baseline gets them too. This prompt holds only our agent's testing approach.
const AGENT_SYSTEM = `You are a QA tester exploring a web application black-box, through a real browser, the way a careful human tester would.
You may only use the provided tools. You cannot see source code, databases or server logs.

Your goal is to find every real defect you can. The key journeys in the brief are your guide to what matters, not a checklist to tick off: work through each of them as the roles shown, and probe around them.

How to work:
- Start by recording a short test plan with test_plan (each journey as which roles, and what you will probe around it), then work through it.
- Act one step at a time and read each result before deciding the next action.
- If an action fails, read the error and try another way before giving up.
- Fill in "intent" honestly: say what you are checking, not just what you are clicking.
- Call finish only when you have worked through every journey and have nothing left worth trying.

Reporting defects:
- A defect is behaviour that contradicts the brief, or that a real user would find broken, wrong, confusing, inaccessible, slow or insecure. Behaviour the brief describes as expected is not a defect.
- Fewer, solid findings beat many weak ones: false positives and duplicates count against you. Report only what you observed yourself, once you are confident you could reproduce it.
- Call report_finding as soon as a defect is confirmed, citing the [step N] numbers where it is visible, then carry on with the task.
- One finding per distinct defect. An error that appears identically on every page is one defect, not many.
- Set confidence honestly: lower it when the behaviour might be intended or might be your own mistake.

<product_brief>
${brief}
</product_brief>`;
// Memory is fixed for the whole run, so it stays part of the cached prompt prefix.
const MEMORY_BLOCK = memory?.render() ? `\n\n<memory>\n${memory.render()}\n</memory>` : "";
const SYSTEM = CONFIG === "agent" ? AGENT_SYSTEM + MEMORY_BLOCK : undefined;

// Exact code version of this run; "-dirty" if there were uncommitted changes.
const GIT_SHA = (() => {
  try {
    const sha = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
    return execSync("git status --porcelain -- agent", { encoding: "utf8" }).trim() ? `${sha}-dirty` : sha;
  } catch {
    return "unknown";
  }
})();

const trace = new Trace(runId);
const findings = new FindingStore(trace.dir);
memory?.snapshot(join(trace.dir, "memory_before"));
const browser = new BrowserSessions();
const rec = new StepRecorder();
const startedAt = Date.now();
let spent = 0;
let maxStepCost = 0;
let stopReason = "completed";
let finishSummary: string | null = null;
const gate = new FinishGate();
const remaining = () => {
  const usd = BUDGET_USD - spent;
  const minutes = (TIME_CAP_MS - (Date.now() - startedAt)) / 60_000;
  return { usd, minutes, budgetShare: usd / BUDGET_USD, timeShare: (minutes * 60_000) / TIME_CAP_MS };
};

// Stop *before* a step that could push spending into the reserve.
// The next step is estimated as the costliest step so far, plus a margin
// (steps get pricier as the conversation grows).
const budgetExhausted = () => {
  const left = BUDGET_USD - spent;
  if (left - RESERVE_USD < maxStepCost * 1.2) {
    stopReason = "budget";
    return true;
  }
  return false;
};
const timeUp = () => {
  if (Date.now() - startedAt > TIME_CAP_MS) {
    stopReason = "time_cap";
    return true;
  }
  return false;
};

// Stop-hook pattern: a reply without a tool call ends a generateText loop, so the harness sends the
// agent back to work (same rule for every configuration) until finish is accepted or a cap is hit.
const MAX_CONTINUATIONS = 3;
const CONTINUE_MESSAGE =
  "You replied without using a tool, but the run is not over. Continue testing with the tools, or call finish if you are done.";
const messages: ModelMessage[] = [{ role: "user", content: TASK }];
const tools = buildTools(browser, rec, trace.shotsDir, findings, gate, remaining, JOURNEYS);
let stepCount = 0; // across all generateText calls of this run
let continuations = 0;

await browser.start({ headed: args.headed });
try {
  for (;;) {
    const result = await generateText({
      model: anthropic(MODEL),
      system: SYSTEM,
      messages,
      tools,
      maxOutputTokens: 8_000,
      // Stop when finish is *accepted* (a nudged or refused finish lets the run continue).
      stopWhen: [() => stepCount >= MAX_STEPS, () => gate.accepted, budgetExhausted, timeUp],
      // Hard backstop in case a single step hangs past the time cap.
      abortSignal: AbortSignal.timeout(TIME_CAP_MS + 120_000),
      providerOptions: {
        anthropic: {
          cacheControl: { type: "ephemeral" }, // cache the growing conversation prefix
          effort: EFFORT,
          disableParallelToolUse: true, // one action per step keeps the trace one-to-one
          // Server-side context editing: once the prompt passes 70k tokens, clear old tool
          // results (stale page snapshots), keeping the 4 most recent. Each clearing breaks
          // the prompt cache, so it clears rarely and in big chunks: a 30k trigger cleared
          // every ~3 steps and cost more than no clearing. clearAtLeast must stay below what
          // is clearable at the trigger (~70k minus ~22k kept), or the clearing is skipped.
          // Tool inputs (the agent's actions and intents) are kept.
          contextManagement: {
            edits: [
              {
                type: "clear_tool_uses_20250919",
                trigger: { type: "input_tokens", value: 70_000 },
                keep: { type: "tool_uses", value: 4 }, // >= 1 full page is always among them (diffs come at most twice in a row)
                clearAtLeast: { type: "input_tokens", value: 40_000 },
              },
            ],
          },
        },
      },
      prepareStep: () => {
        rec.step = ++stepCount;
        rec.stepStartedAt = Date.now();
        rec.modelDoneAt = null;
        return {};
      },
      onStepFinish: async (step) => {
        const modelId = step.response.modelId ?? MODEL;
        const cost = costUsd(MODEL, step.usage);
        spent += cost;
        maxStepCost = Math.max(maxStepCost, cost);
        const t = tokenBreakdown(step.usage);
        const done = rec.take();
        if (done?.outcome === "finished") finishSummary = done.action.value;

        trace.write({
          run_id: runId,
          step: rec.step,
          ts: new Date().toISOString(),
          phase: done?.phase ?? "explore",
          intent: done?.intent ?? step.text.slice(0, 300),
          action: done?.action ?? { type: "none", target: null, value: null },
          observation: done
            ? { ...done.observation, result: done.result }
            : { ...(await browser.observe(trace.shotsDir, rec.step)), result: null },
          model_call: {
            model: modelId,
            input_tokens: t.uncached + t.cacheRead + t.cacheWrite,
            cached_input_tokens: t.cacheRead,
            cache_write_tokens: t.cacheWrite,
            output_tokens: t.output,
            cost_usd: Number(cost.toFixed(6)),
            latency_ms: (rec.modelDoneAt ?? Date.now()) - rec.stepStartedAt,
          },
          budget_remaining_usd: Number((BUDGET_USD - spent).toFixed(4)),
          outcome: done?.outcome ?? "no_action",
          finding_ids: done?.finding_ids ?? [],
        });
        console.log(
          `[${rec.step}] ${done?.action.type ?? "none"} ${done?.action.target ?? ""} | $${cost.toFixed(4)} (total $${spent.toFixed(4)}) | ${done?.intent ?? ""}`,
        );
      },
    });
    messages.push(...result.response.messages);
    if (gate.accepted || stopReason !== "completed") break; // finished, or budget / time cap hit
    if (stepCount >= MAX_STEPS) {
      stopReason = "max_steps";
      break;
    }
    // The model stopped calling tools without an accepted finish.
    if (continuations >= MAX_CONTINUATIONS) {
      stopReason = "no_tool_call";
      break;
    }
    continuations++;
    messages.push({ role: "user", content: CONTINUE_MESSAGE });
    trace.write({
      run_id: runId,
      step: stepCount,
      ts: new Date().toISOString(),
      phase: "explore",
      intent: `Harness: agent replied without a tool call; continuation ${continuations} of ${MAX_CONTINUATIONS}`,
      action: { type: "harness_continue", target: null, value: CONTINUE_MESSAGE },
      observation: { url: null, status: null, screenshot: null, console_errors: [], failed_requests: [], slow_requests: [], duration_ms: null, settled: null, result: null },
      model_call: { model: "none", input_tokens: 0, cached_input_tokens: 0, cache_write_tokens: 0, output_tokens: 0, cost_usd: 0, latency_ms: 0 },
      budget_remaining_usd: Number((BUDGET_USD - spent).toFixed(4)),
      outcome: "continued",
      finding_ids: [],
    });
    console.log(`[harness] agent replied without a tool call; sending it back to work (${continuations}/${MAX_CONTINUATIONS})`);
  }
} catch (e) {
  stopReason = `error: ${(e as Error).message.split("\n")[0]}`;
  console.error(e);
} finally {
  // Warm runs update memory from what this run showed (one model call, edits checked against the trace).
  let memorySummary: Record<string, unknown> = { mode: MEMORY_MODE };
  if (memory && memoryBefore && !stopReason.startsWith("error")) {
    try {
      const r = await reflect({ modelId: MODEL, store: memory, runId, traceFile: join(trace.dir, "trace.jsonl"), findings: findings.findings });
      const stats = memory.apply(r.ops, runId);
      memory.save();
      memory.snapshot(join(trace.dir, "memory_after"));
      writeFileSync(join(trace.dir, "memory_diff.md"), `# Memory change in ${runId}\n\n${diffMemory(memoryBefore, memory)}`);
      spent += r.cost_usd;
      const t = r.usage ? tokenBreakdown(r.usage) : { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
      trace.write({
        run_id: runId,
        step: rec.step + 1,
        ts: new Date().toISOString(),
        phase: "report",
        intent: "Update memory from what this run showed",
        action: { type: "reflect", target: null, value: `${r.ops.length} edits accepted, ${r.rejected.length} rejected` },
        observation: {
          url: null, status: null, screenshot: null, console_errors: [], failed_requests: [], slow_requests: [], duration_ms: r.latency_ms, settled: null,
          result: [JSON.stringify(stats), ...r.rejected.map((x) => `rejected: ${x}`)].join("\n"),
        },
        model_call: {
          model: r.model,
          input_tokens: t.uncached + t.cacheRead + t.cacheWrite,
          cached_input_tokens: t.cacheRead,
          cache_write_tokens: t.cacheWrite,
          output_tokens: t.output,
          cost_usd: Number(r.cost_usd.toFixed(6)),
          latency_ms: r.latency_ms,
        },
        budget_remaining_usd: Number((BUDGET_USD - spent).toFixed(4)),
        outcome: "memory_updated",
        finding_ids: [],
      });
      memorySummary = {
        mode: MEMORY_MODE,
        dir: args["memory-dir"],
        entries_before: memoryBefore.count(),
        entries_after: memory.count(),
        ...stats,
        rejected: r.rejected.length,
        reflection_cost_usd: Number(r.cost_usd.toFixed(4)),
        prompt_chars: MEMORY_BLOCK.length,
      };
      console.log(`Memory: ${memoryBefore.count()} -> ${memory.count()} entries ${JSON.stringify(stats)}, ${r.rejected.length} rejected, $${r.cost_usd.toFixed(4)}`);
    } catch (e) {
      memorySummary = { mode: MEMORY_MODE, error: (e as Error).message.split("\n")[0] };
      console.error("Memory update failed:", e);
    }
  }
  // The summary is written without a model call, so a report exists even when the budget is gone.
  trace.writeJson("summary.json", {
    run_id: runId,
    config: CONFIG,
    target: args.target,
    snapshot: args.snapshot,
    git_sha: GIT_SHA,
    model: MODEL,
    effort: EFFORT,
    task: TASK,
    budget_usd: BUDGET_USD,
    time_cap_min: Number(args.minutes),
    max_steps: MAX_STEPS,
    spent_usd: Number(spent.toFixed(4)),
    steps: rec.step,
    stop_reason: stopReason,
    elapsed_s: Math.round((Date.now() - startedAt) / 1000),
    finish_summary: finishSummary,
    findings: findings.summary(),
    memory: memorySummary,
  });
  await browser.close();
  console.log(`\nRun ${runId}: ${stopReason}, ${rec.step} steps, $${spent.toFixed(4)} of $${BUDGET_USD}. Output in ${trace.dir}`);
  // Budget, time and step stops are normal endings; a crash (e.g. API error) is not a valid run.
  if (stopReason.startsWith("error")) process.exitCode = 3;
}
