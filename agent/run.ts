import { generateText, isStepCount } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { parseArgs } from "node:util";
import { MODEL_ID } from "./config.js";
import { BrowserSessions } from "./browser.js";
import { costUsd, tokenBreakdown } from "./pricing.js";
import { Trace } from "./trace.js";
import { FinishGate, StepRecorder, buildTools } from "./tools.js";
import { FindingStore } from "./findings.js";

const { values: args } = parseArgs({
  options: {
    "run-id": { type: "string" },
    // agent = our agent (brief + QA instructions); naive = the spec's baseline: same model,
    // tools, budget and caps, but only the prompt "test this app and report bugs".
    config: { type: "string", default: "agent" },
    target: { type: "string", default: "erpnext" },
    // Which database snapshot the app was reset to (recorded for scoring; reset is done by the harness).
    snapshot: { type: "string", default: "unknown" },
    budget: { type: "string", default: "3.00" },
    minutes: { type: "string", default: "25" },
    "max-steps": { type: "string", default: "150" },
    task: { type: "string" },
    headed: { type: "boolean", default: false },
    overwrite: { type: "boolean", default: false },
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

const NAIVE_PROMPT = "test this app and report bugs";
const TASK =
  CONFIG === "naive"
    ? NAIVE_PROMPT
    : (args.task ??
      "Test the application described in the product brief. Complete each key journey as the roles shown, try what real users do along the way, and report every defect you confirm. When you have covered what you can, call finish with a summary of what you tested and what you would test next.");

const brief = readFileSync("target/brief.md", "utf8");
// Mechanics of the tools (refs, snapshots, cleared history) live in the tool descriptions,
// so the naive baseline gets them too. This prompt holds only our agent's testing approach.
const AGENT_SYSTEM = `You are a QA tester exploring a web application black-box, through a real browser, the way a careful human tester would.
You may only use the provided tools. You cannot see source code, databases or server logs.

How to work:
- Act one step at a time and read each result before deciding the next action.
- If an action fails, read the error and try another way before giving up.
- Fill in "intent" honestly: say what you are checking, not just what you are clicking.
- When the task is done, or clearly cannot be done, call finish with a short summary.

Reporting defects:
- A defect is behaviour that contradicts the brief, or that a real user would find broken, wrong, confusing, inaccessible, slow or insecure. Behaviour the brief describes as expected is not a defect.
- Fewer, solid findings beat many weak ones: false positives and duplicates count against you. Report only what you observed yourself, once you are confident you could reproduce it.
- Call report_finding as soon as a defect is confirmed, citing the [step N] numbers where it is visible, then carry on with the task.
- One finding per distinct defect. An error that appears identically on every page is one defect, not many.
- Set confidence honestly: lower it when the behaviour might be intended or might be your own mistake.

<product_brief>
${brief}
</product_brief>`;
const SYSTEM = CONFIG === "agent" ? AGENT_SYSTEM : undefined;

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

await browser.start({ headed: args.headed });
try {
  const result = await generateText({
    model: anthropic(MODEL_ID),
    system: SYSTEM,
    prompt: TASK,
    tools: buildTools(browser, rec, trace.shotsDir, findings, gate, remaining),
    maxOutputTokens: 8_000,
    // Stop when finish is *accepted* (a nudged finish lets the run continue).
    stopWhen: [isStepCount(MAX_STEPS), () => gate.accepted, budgetExhausted, timeUp],
    // Hard backstop in case a single step hangs past the time cap.
    abortSignal: AbortSignal.timeout(TIME_CAP_MS + 120_000),
    providerOptions: {
      anthropic: {
        cacheControl: { type: "ephemeral" }, // cache the growing conversation prefix
        effort: "medium",
        disableParallelToolUse: true, // one action per step keeps the trace one-to-one
        // Server-side context editing: once the prompt passes 70k tokens, clear old tool
        // results (stale page snapshots), keeping the 3 most recent. Each clearing breaks
        // the prompt cache, so it clears rarely and in big chunks: a 30k trigger cleared
        // every ~3 steps and cost more than no clearing. clearAtLeast must stay below what
        // is clearable at the trigger (~70k minus ~22k kept), or the clearing is skipped.
        // Tool inputs (the agent's actions and intents) are kept.
        contextManagement: {
          edits: [
            {
              type: "clear_tool_uses_20250919",
              trigger: { type: "input_tokens", value: 70_000 },
              keep: { type: "tool_uses", value: 3 },
              clearAtLeast: { type: "input_tokens", value: 40_000 },
            },
          ],
        },
      },
    },
    prepareStep: ({ stepNumber }) => {
      rec.step = stepNumber + 1;
      rec.stepStartedAt = Date.now();
      rec.modelDoneAt = null;
      return {};
    },
    onStepFinish: async (step) => {
      const modelId = step.response.modelId ?? MODEL_ID;
      const cost = costUsd(MODEL_ID, step.usage);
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
  if (stopReason === "completed" && !finishSummary && result.steps.length >= MAX_STEPS) stopReason = "max_steps";
} catch (e) {
  stopReason = `error: ${(e as Error).message.split("\n")[0]}`;
  console.error(e);
} finally {
  // The summary is written without a model call, so a report exists even when the budget is gone.
  trace.writeJson("summary.json", {
    run_id: runId,
    config: CONFIG,
    target: args.target,
    snapshot: args.snapshot,
    git_sha: GIT_SHA,
    model: MODEL_ID,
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
  });
  await browser.close();
  console.log(`\nRun ${runId}: ${stopReason}, ${rec.step} steps, $${spent.toFixed(4)} of $${BUDGET_USD}. Output in ${trace.dir}`);
  // Budget, time and step stops are normal endings; a crash (e.g. API error) is not a valid run.
  if (stopReason.startsWith("error")) process.exitCode = 3;
}
