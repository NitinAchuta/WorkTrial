// The agent's memory across runs: readable, diffable, bounded Markdown files (generic heuristics + per-app notes + past findings).
//   memory/generic.md                  testing heuristics that transfer to any app
//   memory/apps/<target>/notes.md      where things are and how to do things in this app
//   memory/apps/<target>/recheck.md    the agent's own past findings, to re-check (regression)
// One entry per line: - [A03] text {src:<run>#<step> verified:<run> hits:2 stale:<run>}
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type MemoryFile = "generic" | "app" | "recheck";
export type Entry = { id: string; text: string; src: string; verified: string; hits: number; stale: string | null };

const FILES: Record<MemoryFile, { prefix: string; cap: number; title: string }> = {
  generic: { prefix: "G", cap: 40, title: "Generic testing heuristics (transfer to any web app)" },
  app: { prefix: "A", cap: 50, title: "Notes about this app (where things are, how to do things, quirks)" },
  recheck: { prefix: "R", cap: 20, title: "Defects I reported in earlier runs (re-check them)" },
};
const MAX_PROMPT_CHARS = 12_000; // ~3k tokens; the memory block stays a small, cached part of the prompt
const LINE = /^- \[([GAR]\d+)\] (.*?) \{(.*)\}$/;

export type MemoryOp = {
  op: "add" | "verify" | "contradict" | "edit" | "delete";
  file: MemoryFile;
  id: string | null;
  text: string | null;
  src: string | null; // "<run>#<step>" for add/verify/edit
};

export type ApplyStats = { added: number; verified: number; contradicted: number; edited: number; deleted: number; expired: number; evicted: number };

export class MemoryStore {
  readonly entries: Record<MemoryFile, Entry[]> = { generic: [], app: [], recheck: [] };

  constructor(readonly dir: string, readonly target: string) {
    for (const f of Object.keys(FILES) as MemoryFile[]) {
      const path = this.path(f);
      if (existsSync(path)) this.entries[f] = readFileSync(path, "utf8").split("\n").flatMap((l) => parseLine(l) ?? []);
    }
  }

  path(f: MemoryFile) {
    return f === "generic" ? join(this.dir, "generic.md") : join(this.dir, "apps", this.target, f === "app" ? "notes.md" : "recheck.md");
  }

  count() {
    return Object.values(this.entries).reduce((n, es) => n + es.length, 0);
  }

  find(f: MemoryFile, id: string | null) {
    return this.entries[f].find((e) => e.id === id);
  }

  private nextId(f: MemoryFile) {
    const n = Math.max(0, ...this.entries[f].map((e) => Number(e.id.slice(1)))) + 1;
    return `${FILES[f].prefix}${String(n).padStart(2, "0")}`;
  }

  // Applies validated edits for one run, then expiry and caps.
  apply(ops: MemoryOp[], runId: string): ApplyStats {
    const stats: ApplyStats = { added: 0, verified: 0, contradicted: 0, edited: 0, deleted: 0, expired: 0, evicted: 0 };
    const touched = new Set<Entry>();
    for (const op of ops) {
      const list = this.entries[op.file];
      const e = this.find(op.file, op.id);
      if (op.op === "add" && op.text) {
        const entry = { id: this.nextId(op.file), text: clean(op.text), src: op.src ?? runId, verified: runId, hits: 1, stale: null };
        list.push(entry);
        touched.add(entry);
        stats.added++;
      } else if (op.op === "verify" && e) {
        e.hits++;
        e.verified = runId;
        e.stale = null;
        touched.add(e);
        stats.verified++;
      } else if (op.op === "edit" && e && op.text) {
        e.text = clean(op.text);
        e.verified = runId;
        e.stale = null;
        touched.add(e);
        stats.edited++;
      } else if (op.op === "contradict" && e) {
        // Contradicted in two different runs -> removed; the first time -> marked stale.
        if (e.stale && e.stale !== runId) {
          list.splice(list.indexOf(e), 1);
          stats.deleted++;
        } else {
          e.stale = runId;
          touched.add(e);
          stats.contradicted++;
        }
      } else if (op.op === "delete" && e) {
        list.splice(list.indexOf(e), 1);
        stats.deleted++;
      }
    }
    // A stale entry that this run did not re-verify expires.
    for (const f of Object.keys(FILES) as MemoryFile[]) {
      const before = this.entries[f].length;
      this.entries[f] = this.entries[f].filter((e) => !(e.stale && e.stale !== runId && !touched.has(e)));
      stats.expired += before - this.entries[f].length;
    }
    stats.evicted = this.enforceCaps();
    return stats;
  }

  // Least-confirmed first, then oldest.
  private enforceCaps(): number {
    let evicted = 0;
    const evictOne = (f: MemoryFile) => {
      const victim = [...this.entries[f]].sort((a, b) => a.hits - b.hits || num(a.id) - num(b.id))[0];
      this.entries[f].splice(this.entries[f].indexOf(victim), 1);
      evicted++;
    };
    for (const f of Object.keys(FILES) as MemoryFile[]) while (this.entries[f].length > FILES[f].cap) evictOne(f);
    while (this.render().length > MAX_PROMPT_CHARS && this.entries.app.length) evictOne("app");
    return evicted;
  }

  save() {
    for (const f of Object.keys(FILES) as MemoryFile[]) {
      const path = this.path(f);
      mkdirSync(dirname(path), { recursive: true });
      const lines = [...this.entries[f]].sort((a, b) => num(a.id) - num(b.id)).map(formatLine);
      writeFileSync(path, `# ${FILES[f].title}\n\n${lines.join("\n")}${lines.length ? "\n" : ""}`);
    }
  }

  // What the agent sees: entries without bookkeeping, framed as hints to verify.
  render(): string {
    if (!this.count()) return "";
    const section = (f: MemoryFile, heading: string) =>
      this.entries[f].length
        ? `## ${heading}\n${this.entries[f].map((e) => `- [${e.id}] ${e.text}${e.hits > 1 ? ` (confirmed in ${e.hits} runs)` : ""}${e.stale ? " (may be out of date)" : ""}`).join("\n")}\n`
        : "";
    return [
      "Notes from your earlier test runs. The app may have changed since: verify a note before relying on it, and never report a finding from memory alone; confirm it in this run.",
      section("generic", "General testing heuristics"),
      section("app", "This app"),
      section(
        "recheck",
        "Defects you reported before: re-check each one while you work through the journeys. Re-checking them is not the task and not a reason to finish",
      ),
    ]
      .filter(Boolean)
      .join("\n");
  }

  // Copies this store's files (generic + this app) into a run folder.
  snapshot(to: string) {
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    for (const f of Object.keys(FILES) as MemoryFile[]) {
      const from = this.path(f);
      if (existsSync(from)) cpSync(from, join(to, f === "generic" ? "generic.md" : `${this.target}.${f === "app" ? "notes" : "recheck"}.md`));
    }
  }
}

// "What did it know now that it didn't before": entries added, changed or removed between two states.
export function diffMemory(before: MemoryStore, after: MemoryStore): string {
  const lines: string[] = [];
  for (const f of Object.keys(FILES) as MemoryFile[]) {
    const b = new Map(before.entries[f].map((e) => [e.id, e]));
    const a = new Map(after.entries[f].map((e) => [e.id, e]));
    const out: string[] = [];
    for (const [id, e] of a) {
      const old = b.get(id);
      if (!old) out.push(`+ [${id}] ${e.text}`);
      else if (old.text !== e.text) out.push(`~ [${id}] ${old.text}  ->  ${e.text}`);
      else if (old.hits !== e.hits || old.stale !== e.stale) out.push(`  [${id}] hits ${old.hits}->${e.hits}${e.stale ? `, stale (${e.stale})` : ""}`);
    }
    for (const [id, e] of b) if (!a.has(id)) out.push(`- [${id}] ${e.text}`);
    if (out.length) lines.push(`## ${FILES[f].title}`, ...out, "");
  }
  return lines.length ? lines.join("\n") : "No change.\n";
}

export function cloneStore(s: MemoryStore): MemoryStore {
  const c = Object.create(MemoryStore.prototype) as MemoryStore;
  Object.assign(c, { dir: s.dir, target: s.target, entries: JSON.parse(JSON.stringify(s.entries)) });
  return c;
}

function parseLine(line: string): Entry | null {
  const m = line.trim().match(LINE);
  if (!m) return null;
  const meta = Object.fromEntries(m[3].split(/\s+/).filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf(":")), kv.slice(kv.indexOf(":") + 1)]));
  return { id: m[1], text: m[2], src: meta.src ?? "", verified: meta.verified ?? "", hits: Number(meta.hits ?? 1), stale: meta.stale ?? null };
}

const formatLine = (e: Entry) => `- [${e.id}] ${e.text} {src:${e.src} verified:${e.verified} hits:${e.hits}${e.stale ? ` stale:${e.stale}` : ""}}`;
const clean = (t: string) => t.replace(/[{}\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
const num = (id: string) => Number(id.slice(1));
