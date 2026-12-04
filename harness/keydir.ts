// Resolves the answer-key folder (bugs.json + triage/) and refuses any path inside this repo,
// so ground truth and triage verdicts can never be committed or read by the agent.
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");

export function keyDir(path: string | undefined): string {
  if (!path) throw new Error("Pass --key <folder outside the repo that holds bugs.json>");
  const dir = resolve(path);
  const rel = relative(REPO_ROOT, dir);
  // Inside the repo = a relative path that doesn't climb out (on another drive, `relative` returns an absolute path).
  // The one exception is eval/ground-truth/, where the keys are shipped after the evaluation so the numbers can be
  // reproduced. The agent's image excludes it (.dockerignore), and the agent only ever reads the product brief.
  const shipped = rel.split(/[\\/]/).slice(0, 2).join("/") === "eval/ground-truth";
  if (!shipped && (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))))
    throw new Error(`Refusing ${dir}: the answer key and triage files must live outside the repo (${REPO_ROOT}) or in eval/ground-truth/.`);
  return dir;
}

export type Bug = { id: string; snapshots?: string[]; versions?: string[] };

// Only the fields scoring needs are read: an id and the snapshots the bug is active in.
// Accepts bugs.json, or a Markdown table with an "ID" column and one column per snapshot (v1, v2, ...).
export function loadBugs(dir: string): Bug[] {
  const json = join(dir, "bugs.json");
  if (existsSync(json)) {
    const raw = JSON.parse(readFileSync(json, "utf8"));
    const bugs: Bug[] = Array.isArray(raw) ? raw : raw.bugs;
    if (!Array.isArray(bugs) || bugs.some((b) => typeof b?.id !== "string")) throw new Error(`${json} must be an array of bugs with an "id"`);
    return bugs;
  }
  const tables = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".md"))
    .map((name) => ({ name, bugs: parseMarkdownKey(readFileSync(join(dir, name), "utf8"), name) }))
    .filter((t) => t.bugs);
  if (tables.length > 1)
    throw new Error(`Several answer-key tables in ${dir} (${tables.map((t) => t.name).join(", ")}); keep only the key there, or provide bugs.json`);
  if (tables.length === 1) return tables[0].bugs!;
  throw new Error(`No answer key in ${dir}: expected bugs.json or a .md file with an "| ID |" table`);
}

const ACTIVE = new Set(["✓", "✔", "✅", "x", "yes", "y", "present", "active", "new", "true", "1"]);
const INACTIVE = new Set(["", "-", "—", "–", "no", "n", "✗", "✘", "❌", "fixed", "removed", "false", "0", "n/a"]);

// Reads only the ID column and the snapshot columns (v1, v2, ...); every other column is ignored.
export function parseMarkdownKey(text: string, source: string): Bug[] | null {
  const rows = text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("|"));
  const cells = (row: string) => row.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const headerAt = rows.findIndex((r) => cells(r).some((c) => c.toLowerCase() === "id"));
  if (headerAt < 0) return null;
  const header = cells(rows[headerAt]).map((c) => c.toLowerCase());
  const idCol = header.indexOf("id");
  const snapCols = header.map((h, i) => [h, i] as const).filter(([h]) => /^v\d+$|^clean$/.test(h));
  const bugs: Bug[] = [];
  for (const row of rows.slice(headerAt + 1)) {
    const c = cells(row);
    if (c.every((x) => /^:?-+:?$/.test(x) || x === "")) continue; // separator row
    const id = c[idCol]?.replace(/[*`]/g, "");
    if (!id) continue;
    const snapshots: string[] = [];
    for (const [snap, i] of snapCols) {
      const v = (c[i] ?? "").replace(/[*`]/g, "").toLowerCase();
      if (ACTIVE.has(v)) snapshots.push(snap);
      else if (!INACTIVE.has(v)) throw new Error(`${source}: bug ${id} has "${c[i]}" in column ${snap}; use x / ✓ / yes for active or blank / no / fixed for not active`);
    }
    bugs.push({ id, snapshots });
  }
  return bugs.length ? bugs : null;
}

export const activeIn = (bug: Bug, snapshot: string) => {
  const list = bug.snapshots ?? bug.versions;
  return !list || list.includes(snapshot);
};

export function triageDir(dir: string) {
  const t = join(dir, "triage");
  mkdirSync(t, { recursive: true });
  return t;
}

// runs/eval/warm_2 -> eval__warm_2.json
export const triageFile = (dir: string, runId: string) => join(triageDir(dir), `${runId.replace(/[\\/]/g, "__")}.json`);
