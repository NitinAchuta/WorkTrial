// Run viewer, QA summary and charts: written from run files, content escaped, charts drawn from scores.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReport } from "../harness/report.js";
import { learningCurve, recallVsCost } from "../harness/charts.js";
import { tempDir } from "./fake-app.js";

test("writes a viewer and a QA summary, escaping everything taken from the run", () => {
  const dir = join(tempDir("report"), "cold_1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "summary.json"), JSON.stringify({ run_id: "eval/cold_1", config: "agent", model: "m", spent_usd: 1.5, budget_usd: 5, steps: 2, stop_reason: "budget", elapsed_s: 90 }));
  const step = (n: number, phase: string) => ({
    step: n, ts: "", phase, intent: "check <b>totals</b>", action: { type: "click", target: "e1", value: null },
    observation: { url: "/desk/quotation", status: 200, screenshot: `shots/00${n}.png`, console_errors: [], failed_requests: [], result: "done" },
    model_call: { model: "m", input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, cost_usd: 0.75, latency_ms: 1 },
    budget_remaining_usd: 3.5, outcome: "ok", finding_ids: n === 2 ? ["F-001"] : [],
  });
  writeFileSync(join(dir, "trace.jsonl"), [step(1, "journey"), step(2, "review")].map((s) => JSON.stringify(s)).join("\n"));
  writeFileSync(join(dir, "findings.json"), JSON.stringify([{
    id: "F-001", title: "Total wrong <script>alert(1)</script>", severity: "major", category: "data", account: { role: "sales", user: "u" },
    steps: ["Log in"], expected: "392.57", actual: "370.35", confidence: 0.8, evidence: { trace_steps: [2], screenshots: ["shots/002.png"], console_errors: [], failed_requests: [] },
    url: "/desk/quotation", replay_script: "npm run replay -- x",
  }]));
  writeFileSync(join(dir, "journeys.json"), JSON.stringify({ coverage: { J1: { reached: ["quotation submitted"], total: 5, complete: false } } }));
  buildReport(dir);
  const viewer = readFileSync(join(dir, "index.html"), "utf8");
  const summary = readFileSync(join(dir, "summary.html"), "utf8");
  assert.ok(!viewer.includes("<script>alert(1)"), "finding titles are escaped");
  assert.match(viewer, /Total wrong &lt;script&gt;/);
  assert.match(viewer, /<tr id="step-2">/);
  assert.match(viewer, /<a href="#step-2">step 2<\/a>/, "evidence links to the trace step");
  assert.match(viewer, /journey<\/td><td class="num">1<\/td><td class="num">\$0\.75/, "cost is split by phase");
  assert.match(summary, /Finish J1 \(1\/5 milestones\)/, "what to test next comes from uncovered journeys");
});

test("charts plot one point per scored run and leave out the warm-up", () => {
  const run = (run_id: string, group: string, recall: number, cost_usd: number) => ({ run_id, group, recall, cost_usd, journey_milestones: recall }) as any;
  const runs = [run("eval/warmup_0", "warmup", 0.2, 5), run("eval/warm_1", "warm", 0.4, 5), run("eval/warm_2", "warm", 0.5, 5), run("eval/cold_1", "cold", 0.3, 5), run("eval/naive_1", "naive", 0.1, 0.1)];
  const scatter = recallVsCost(runs);
  assert.equal((scatter.match(/<circle /g) ?? []).length, 4, "warm-up is unscored and not plotted");
  assert.match(scatter, /<svg[^>]+viewBox/);
  const curve = learningCurve(runs);
  assert.match(curve, />warm-up</);
  assert.match(curve, />run 2</);
  assert.match(curve, /cold recall range/);
});
