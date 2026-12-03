// Writes a run's browsable viewer (index.html) and one-page QA-lead summary (summary.html) into the run folder.
//   npm run report -- runs/<run_id> [runs/<other_id> ...]
// Static, self-contained HTML: data is inlined, screenshots are linked relative to the run folder.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findRuns } from "./triage.js";

type Step = {
  step: number;
  ts: string;
  phase: string;
  intent: string;
  action: { type: string; target: string | null; value: string | null };
  observation: {
    url: string | null;
    status: number | null;
    screenshot: string | null;
    console_errors: string[];
    failed_requests: string[];
    slow_requests?: string[];
    duration_ms?: number | null;
    result?: string | null;
  };
  model_call: { model: string; input_tokens: number; cached_input_tokens: number; output_tokens: number; cost_usd: number; latency_ms: number };
  budget_remaining_usd: number;
  outcome: string;
  finding_ids: string[];
};
type Finding = {
  id: string;
  title: string;
  severity: string;
  category: string;
  account: { role: string; user: string };
  steps: string[];
  expected: string;
  actual: string;
  confidence: number;
  evidence: { trace_steps: number[]; screenshots: string[]; console_errors: string[]; failed_requests: string[] };
  url: string | null;
  replay_script: string | null;
};

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (x: number) => `$${x.toFixed(x < 0.1 ? 4 : 2)}`;
const SEVERITY_RANK: Record<string, number> = { critical: 4, major: 3, minor: 2, cosmetic: 1 };
const readJson = <T>(path: string, fallback: T): T => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);

const STYLE = `
:root { --bg:#fbfbfa; --fg:#1d1d1b; --muted:#6b6b66; --line:#e4e3df; --card:#fff; --accent:#2d5bd7;
  --critical:#b42318; --major:#c4540c; --minor:#8a6d00; --cosmetic:#5c6670; --ok:#1f7a3a; }
@media (prefers-color-scheme: dark) { :root { --bg:#17171a; --fg:#ececea; --muted:#9a9a96; --line:#2e2e33; --card:#1f1f23;
  --accent:#7d9cff; --critical:#ff8a80; --major:#ffab70; --minor:#e8c766; --cosmetic:#a9b4bf; --ok:#6fcf8f; } }
* { box-sizing:border-box } body { margin:0; padding:24px 16px; background:var(--bg); color:var(--fg);
  font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif } main { max-width:1100px; margin:0 auto }
h1 { font-size:22px; margin:0 0 4px } h2 { font-size:16px; margin:28px 0 10px; border-bottom:1px solid var(--line); padding-bottom:4px }
.muted { color:var(--muted) } .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px }
.stat { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:10px 12px }
.stat b { display:block; font-size:18px } table { width:100%; border-collapse:collapse; background:var(--card) }
th,td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); vertical-align:top }
th { font-weight:600; color:var(--muted); font-size:12px } td.num { text-align:right; font-variant-numeric:tabular-nums }
.sev { font-weight:600; text-transform:uppercase; font-size:11px } .sev.critical{color:var(--critical)} .sev.major{color:var(--major)}
.sev.minor{color:var(--minor)} .sev.cosmetic{color:var(--cosmetic)}
.finding { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:12px 14px; margin-bottom:10px }
.finding h3 { margin:0 0 6px; font-size:15px } code, pre { font:12px/1.45 ui-monospace,Consolas,monospace }
pre { white-space:pre-wrap; margin:4px 0; max-height:16em; overflow:auto; background:var(--bg); padding:6px; border-radius:4px }
details summary { cursor:pointer; color:var(--accent) } a { color:var(--accent) } .err { color:var(--critical) }
img.shot { max-width:100%; border:1px solid var(--line); border-radius:4px; margin-top:6px }
.tag { display:inline-block; padding:0 6px; border-radius:4px; background:var(--bg); border:1px solid var(--line); font-size:12px }
tr:target { outline:2px solid var(--accent) } .wrap { overflow-x:auto }`;

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;

export function buildReport(runDir: string) {
  const summary = readJson<Record<string, any>>(join(runDir, "summary.json"), {});
  const steps: Step[] = existsSync(join(runDir, "trace.jsonl"))
    ? readFileSync(join(runDir, "trace.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const findings = readJson<Finding[]>(join(runDir, "findings.json"), []);
  const journeys = readJson<{ coverage?: Record<string, { reached: string[]; total: number; complete: boolean }> }>(join(runDir, "journeys.json"), {}).coverage;
  const memoryDiff = existsSync(join(runDir, "memory_diff.md")) ? readFileSync(join(runDir, "memory_diff.md"), "utf8") : null;

  // Cost split by phase and by model (a spec question for the trace).
  const sumBy = (key: (s: Step) => string) => {
    const m = new Map<string, { steps: number; cost: number }>();
    for (const s of steps) {
      const k = key(s);
      const e = m.get(k) ?? { steps: 0, cost: 0 };
      e.steps++;
      e.cost += s.model_call.cost_usd;
      m.set(k, e);
    }
    return [...m].sort((a, b) => b[1].cost - a[1].cost);
  };
  const costTable = (rows: [string, { steps: number; cost: number }][], label: string) =>
    `<table><tr><th>${label}</th><th>Steps</th><th>Cost</th></tr>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.steps}</td><td class="num">${money(v.cost)}</td></tr>`).join("")}</table>`;

  const roles = [...new Set(steps.filter((s) => s.action.type === "login" || s.action.type === "switch_role").map((s) => s.action.target))];
  const pages = [...new Set(steps.map((s) => s.observation.url?.split("?")[0]).filter((u): u is string => !!u))];
  const ranked = [...findings].sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) * b.confidence - (SEVERITY_RANK[a.severity] ?? 0) * a.confidence);
  const journeyRows = journeys
    ? Object.entries(journeys)
        .map(([j, c]) => `<tr><td>${esc(j)}</td><td class="num">${c.reached.length}/${c.total}</td><td>${c.complete ? '<span style="color:var(--ok)">complete</span>' : esc(c.reached.join(", ") || "none")}</td></tr>`)
        .join("")
    : "";

  const header = `<h1>${esc(summary.run_id ?? runDir)}</h1>
<p class="muted">${esc(summary.config ?? "")} · ${esc(summary.model ?? "")}${summary.effort ? ` (${esc(summary.effort)})` : ""} · snapshot ${esc(summary.snapshot ?? "?")} · code ${esc(summary.git_sha ?? "?")} · memory ${esc(summary.memory?.mode ?? "n/a")}</p>
<div class="grid">
<div class="stat"><span class="muted">Cost</span><b>${money(summary.spent_usd ?? 0)}</b><span class="muted">of ${money(summary.budget_usd ?? 0)}</span></div>
<div class="stat"><span class="muted">Steps</span><b>${summary.steps ?? steps.length}</b><span class="muted">${esc(summary.stop_reason ?? "")}</span></div>
<div class="stat"><span class="muted">Time</span><b>${Math.round((summary.elapsed_s ?? 0) / 60)} min</b><span class="muted">${summary.elapsed_s ?? 0} s</span></div>
<div class="stat"><span class="muted">Findings</span><b>${findings.length}</b><span class="muted">${findings.filter((f) => f.severity === "critical" || f.severity === "major").length} critical/major</span></div>
<div class="stat"><span class="muted">Journeys</span><b>${journeys ? Object.values(journeys).reduce((n, c) => n + c.reached.length, 0) + "/" + Object.values(journeys).reduce((n, c) => n + c.total, 0) : "n/a"}</b><span class="muted">milestones reached</span></div>
<div class="stat"><span class="muted">Roles used</span><b>${roles.length}</b><span class="muted">${esc(roles.join(", "))}</span></div>
</div>`;

  const findingCards = ranked
    .map(
      (f) => `<div class="finding" id="${esc(f.id)}">
<h3><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span> ${esc(f.id)} · ${esc(f.title)}</h3>
<p class="muted">${esc(f.category)} · as ${esc(f.account.role)} (${esc(f.account.user)}) · confidence ${f.confidence}${f.url ? ` · ${esc(f.url)}` : ""}</p>
<ol>${f.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
<p><b>Expected:</b> ${esc(f.expected)}<br><b>Actual:</b> ${esc(f.actual)}</p>
<p>Evidence: ${f.evidence.trace_steps.map((n) => `<a href="#step-${n}">step ${n}</a>`).join(", ")}${f.evidence.console_errors.length ? `<pre class="err">${esc(f.evidence.console_errors.join("\n"))}</pre>` : ""}${f.evidence.failed_requests.length ? `<pre class="err">${esc(f.evidence.failed_requests.join("\n"))}</pre>` : ""}</p>
${f.evidence.screenshots.slice(-1).map((s) => `<details><summary>Screenshot</summary><img class="shot" loading="lazy" src="${esc(s)}" alt="Screenshot for ${esc(f.id)}"></details>`).join("")}
${f.replay_script ? `<p>Replay: <code>${esc(f.replay_script)}</code></p>` : ""}
</div>`,
    )
    .join("");

  const stepRows = steps
    .map((s) => {
      const o = s.observation;
      const errors = [...o.console_errors, ...o.failed_requests];
      const what = [s.action.type, s.action.target, s.action.value].filter(Boolean).join(" · ");
      return `<tr id="step-${s.step}"><td class="num">${s.step}</td><td><span class="tag">${esc(s.phase)}</span></td>
<td>${esc(s.intent)}<div class="muted"><code>${esc(what.slice(0, 160))}</code></div>${s.finding_ids.length ? s.finding_ids.map((id) => ` <a href="#${esc(id)}">${esc(id)}</a>`).join("") : ""}</td>
<td>${esc(s.outcome)}${o.result ? `<details><summary>result</summary><pre>${esc(o.result)}</pre></details>` : ""}${errors.length ? `<div class="err">${errors.length} error(s)</div>` : ""}</td>
<td>${esc(o.url ?? "")}${o.duration_ms != null ? `<div class="muted">${(o.duration_ms / 1000).toFixed(1)} s</div>` : ""}</td>
<td class="num">${money(s.model_call.cost_usd)}<div class="muted">${s.model_call.input_tokens}/${s.model_call.output_tokens} tok</div></td>
<td>${o.screenshot ? `<details><summary>view</summary><img class="shot" loading="lazy" src="${esc(o.screenshot)}" alt="Step ${s.step} screenshot"></details>` : ""}</td></tr>`;
    })
    .join("");

  const viewer = page(
    `Run ${summary.run_id ?? runDir}`,
    `${header}
<p><a href="summary.html">One-page QA summary</a></p>
<h2>Findings (${findings.length})</h2>${findingCards || '<p class="muted">No findings.</p>'}
<h2>Coverage</h2>
${journeyRows ? `<table><tr><th>Journey</th><th>Milestones</th><th>Reached</th></tr>${journeyRows}</table>` : '<p class="muted">No journey check for this run.</p>'}
<details><summary>${pages.length} pages visited</summary><pre>${esc(pages.join("\n"))}</pre></details>
<h2>Cost</h2><div class="grid" style="grid-template-columns:1fr 1fr">${costTable(sumBy((s) => s.phase), "Phase")}${costTable(sumBy((s) => s.model_call.model), "Model")}</div>
${memoryDiff ? `<h2>What it learned this run</h2><pre>${esc(memoryDiff)}</pre>` : ""}
${summary.finish_summary ? `<h2>Agent's closing summary</h2><p>${esc(summary.finish_summary)}</p>` : ""}
<h2>Steps (${steps.length})</h2><div class="wrap"><table><tr><th>#</th><th>Phase</th><th>Intent / action</th><th>Outcome</th><th>Page</th><th>Cost</th><th>Shot</th></tr>${stepRows}</table></div>`,
  );

  // One-page QA-lead summary: coverage, top findings, cost, what to test next.
  const notReached = journeys ? Object.entries(journeys).filter(([, c]) => !c.complete).map(([j, c]) => `${j} (${c.reached.length}/${c.total} milestones)`) : [];
  const unreplayable = findings.filter((f) => !f.replay_script).map((f) => f.id);
  const agentNext = String(summary.finish_summary ?? "").match(/(next[^.]*\b(would|i'd)\b[\s\S]*)$/i)?.[1];
  const next = [
    ...notReached.map((j) => `Finish ${j}.`),
    ...(roles.length < 3 && summary.config !== "crawler" ? ["Cover the roles not used in this run."] : []),
    ...(unreplayable.length ? [`Write replays for ${unreplayable.join(", ")}.`] : []),
    ...(agentNext ? [`Agent's own suggestion: ${agentNext}`] : []),
  ];
  const summaryPage = page(
    `QA summary ${summary.run_id ?? runDir}`,
    `${header}
<h2>Top findings</h2>${ranked.length ? `<table><tr><th>Severity</th><th>Finding</th><th>Role</th><th>Confidence</th></tr>${ranked
      .slice(0, 5)
      .map((f) => `<tr><td><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span></td><td><a href="index.html#${esc(f.id)}">${esc(f.id)}</a> ${esc(f.title)}</td><td>${esc(f.account.role)}</td><td class="num">${f.confidence}</td></tr>`)
      .join("")}</table>${ranked.length > 5 ? `<p class="muted">${ranked.length - 5} more in the <a href="index.html">run viewer</a>.</p>` : ""}` : '<p class="muted">No findings.</p>'}
<h2>Coverage</h2>${journeyRows ? `<table><tr><th>Journey</th><th>Milestones</th><th>Reached</th></tr>${journeyRows}</table>` : '<p class="muted">No journey check.</p>'}
<p class="muted">${pages.length} distinct pages · roles: ${esc(roles.join(", ") || "none")}</p>
<h2>Cost</h2><p>${money(summary.spent_usd ?? 0)} of ${money(summary.budget_usd ?? 0)} · ${summary.steps ?? steps.length} steps · ${findings.length ? `${money((summary.spent_usd ?? 0) / findings.length)} per finding` : "no findings"} · stopped: ${esc(summary.stop_reason ?? "")}</p>
<h2>What to test next</h2>${next.length ? `<ul>${next.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : '<p class="muted">Nothing outstanding.</p>'}`,
  );

  writeFileSync(join(runDir, "index.html"), viewer);
  writeFileSync(join(runDir, "summary.html"), summaryPage);
}

if (import.meta.main) {
  const targets = process.argv.slice(2);
  if (!targets.length) {
    console.error("Usage: npm run report -- runs/<run_id> [more runs or folders of runs]");
    process.exit(2);
  }
  for (const t of targets)
    for (const runDir of findRuns(t)) {
      buildReport(runDir);
      console.log(`${runDir}: index.html + summary.html`);
    }
}
