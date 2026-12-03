// Draws the two required charts from eval/score.json as plain SVG: recall vs cost per run, and the warm agent's learning curve.
//   npm run charts -- [--score eval/score.json] [--out eval]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { RunScore } from "./score.js";

const COLORS: Record<string, string> = { warm: "#2d5bd7", warmup: "#2d5bd7", cold: "#c4540c", naive: "#6b6b66", crawler: "#1f7a3a" };
const color = (g: string) => COLORS[g] ?? "#8a3ffc";
const W = 640, H = 420, M = { top: 48, right: 150, bottom: 56, left: 64 };
const PW = W - M.left - M.right, PH = H - M.top - M.bottom;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function frame(title: string, xLabel: string, yLabel: string, xTicks: [number, string][], yTicks: [number, string][], body: string, legend: [string, string][]) {
  const grid = yTicks.map(([y, l]) => `<line x1="${M.left}" x2="${M.left + PW}" y1="${y}" y2="${y}" stroke="#e4e3df"/><text x="${M.left - 8}" y="${y + 4}" text-anchor="end">${esc(l)}</text>`).join("");
  const xt = xTicks.map(([x, l]) => `<line x1="${x}" x2="${x}" y1="${M.top + PH}" y2="${M.top + PH + 5}" stroke="#6b6b66"/><text x="${x}" y="${M.top + PH + 20}" text-anchor="middle">${esc(l)}</text>`).join("");
  const leg = legend.map(([label, c], i) => `<g transform="translate(${M.left + PW + 20},${M.top + 10 + i * 22})"><rect width="12" height="12" rx="2" fill="${c}"/><text x="18" y="10">${esc(label)}</text></g>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12" fill="#1d1d1b">
<rect width="${W}" height="${H}" fill="#fbfbfa"/>
<text x="${M.left}" y="26" font-size="15" font-weight="600">${esc(title)}</text>
${grid}<line x1="${M.left}" x2="${M.left + PW}" y1="${M.top + PH}" y2="${M.top + PH}" stroke="#6b6b66"/>${xt}
<text x="${M.left + PW / 2}" y="${H - 14}" text-anchor="middle" fill="#6b6b66">${esc(xLabel)}</text>
<text transform="translate(18,${M.top + PH / 2}) rotate(-90)" text-anchor="middle" fill="#6b6b66">${esc(yLabel)}</text>
${body}${leg}</svg>`;
}

const yPos = (v: number) => M.top + PH - v * PH; // values are shares 0..1
const pct = (v: number) => `${Math.round(v * 100)}%`;
const shareTicks = (): [number, string][] => [0, 0.25, 0.5, 0.75, 1].map((v) => [yPos(v), pct(v)]);

export function recallVsCost(runs: RunScore[]): string {
  // The warm-up run is unscored by design; it is only the learning curve's starting point.
  const scored = runs.filter((r) => r.recall !== null && r.group !== "warmup");
  const maxCost = Math.max(1, ...scored.map((r) => r.cost_usd)) * 1.1;
  const x = (c: number) => M.left + (c / maxCost) * PW;
  const step = maxCost > 6 ? 2 : 1;
  const xTicks: [number, string][] = Array.from({ length: Math.floor(maxCost / step) + 1 }, (_, i) => [x(i * step), `$${i * step}`]);
  const groups = [...new Set(scored.map((r) => r.group))];
  const points = scored
    .map((r) => `<circle cx="${x(r.cost_usd)}" cy="${yPos(r.recall!)}" r="5" fill="${color(r.group)}" fill-opacity="0.55"><title>${esc(`${r.run_id}: recall ${pct(r.recall!)}, $${r.cost_usd.toFixed(2)}`)}</title></circle>`)
    .join("");
  const means = groups
    .map((g) => {
      const rs = scored.filter((r) => r.group === g);
      const mc = rs.reduce((n, r) => n + r.cost_usd, 0) / rs.length;
      const mr = rs.reduce((n, r) => n + r.recall!, 0) / rs.length;
      return `<g><rect x="${x(mc) - 7}" y="${yPos(mr) - 7}" width="14" height="14" fill="none" stroke="${color(g)}" stroke-width="2.5"/><text x="${x(mc) + 11}" y="${yPos(mr) - 9}" font-weight="600" fill="${color(g)}">${esc(g)} mean</text></g>`;
    })
    .join("");
  return frame("Recall vs cost per run", "Cost per run (USD)", "Recall (share of seeded bugs found)", xTicks, shareTicks(), points + means, groups.map((g) => [`${g} (${scored.filter((r) => r.group === g).length} runs)`, color(g)]));
}

export function learningCurve(runs: RunScore[]): string {
  const order = (id: string) => Number(id.match(/_(\d+)$/)?.[1] ?? 0);
  const chain = runs.filter((r) => r.group === "warm" || r.group === "warmup").sort((a, b) => (a.group === "warmup" ? -1 : 0) - (b.group === "warmup" ? -1 : 0) || order(a.run_id) - order(b.run_id));
  const cold = runs.filter((r) => r.group === "cold" && r.recall !== null).map((r) => r.recall!);
  const n = Math.max(chain.length, 2);
  const x = (i: number) => M.left + (i / (n - 1)) * PW;
  const band = cold.length
    ? `<rect x="${M.left}" y="${yPos(Math.max(...cold))}" width="${PW}" height="${Math.max(2, yPos(Math.min(...cold)) - yPos(Math.max(...cold)))}" fill="#c4540c" fill-opacity="0.12"/><text x="${M.left + PW - 4}" y="${yPos(Math.max(...cold)) - 4}" text-anchor="end" fill="#c4540c">cold recall range</text>`
    : "";
  const line = (key: "recall" | "journey_milestones", c: string, dash = "") => {
    const pts = chain.map((r, i) => [x(i), r[key]] as const).filter(([, v]) => v !== null).map(([px, v]) => [px, yPos(v as number)] as const);
    return pts.length
      ? `<polyline points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${c}" stroke-width="2.5" ${dash}/>${pts.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="4" fill="${c}"/>`).join("")}`
      : "";
  };
  const xTicks: [number, string][] = chain.map((r, i) => [x(i), r.group === "warmup" ? "warm-up" : `run ${order(r.run_id)}`]);
  return frame(
    "Learning curve: warm agent across successive runs",
    "Warm run (memory carried over from the previous run)",
    "Share",
    xTicks,
    shareTicks(),
    band + line("journey_milestones", "#8a8a85", 'stroke-dasharray="6 4"') + line("recall", "#2d5bd7"),
    [["Recall", "#2d5bd7"], ["Milestones reached", "#8a8a85"], ["Cold recall range", "#f3d6c4"]],
  );
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { score: { type: "string", default: "eval/score.json" }, out: { type: "string", default: "eval" } } });
  const { runs } = JSON.parse(readFileSync(values.score!, "utf8")) as { runs: RunScore[] };
  writeFileSync(join(values.out!, "recall_vs_cost.svg"), recallVsCost(runs));
  writeFileSync(join(values.out!, "learning_curve.svg"), learningCurve(runs));
  console.log(`Wrote ${join(values.out!, "recall_vs_cost.svg")} and ${join(values.out!, "learning_curve.svg")} from ${runs.length} runs.`);
}
