// Scripted crawler baseline: finds each standard problem on a fake app, skips logout, and writes replayable findings.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "node:http";
import { runReplay } from "../agent/replay.js";
import { html, startFakeApp } from "./fake-app.js";

let server: Server;
let logoutVisits = 0;
const RUN = "dev/_test_crawler";

before(async () => {
  server = await startFakeApp({
    "/desk": () =>
      html(`<h1>Home</h1><a href="/page-a">Page A</a> <a href="/broken">Broken</a> <a href="/slow">Slow</a> <a href="/form">Form</a> <a href="/logout">Log out</a>`),
    "/page-a": () => html(`<h1>A</h1><img src="/x.png"><script>console.error("boom in page A")</script><a href="/desk">Home</a>`),
    "/slow": async () => {
      await new Promise((r) => setTimeout(r, 3_500));
      return html(`<h1>Slow</h1>`);
    },
    "/form": () =>
      html(`<h1>Form</h1><label>Name <input></label><button onclick="fetch('/api/save',{method:'POST'})">Save</button>`),
    "/api/save": () => ({ status: 500, body: "server error" }),
    "/logout": () => {
      logoutVisits++;
      return html("logged out");
    },
  });
});
after(() => server.close());

test("crawler finds broken links, console errors, accessibility, slow pages and fuzz crashes", { timeout: 300_000 }, async () => {
  rmSync(join("runs", RUN), { recursive: true, force: true });
  // Run the crawler as a separate process without blocking this one: the fake app lives here.
  const r = await new Promise<{ status: number | null; stderr: string }>((resolve) => {
    const child = spawn(
      "npx",
      ["tsx", "baselines/crawler.ts", "--run-id", RUN, "--minutes", "3", "--pages-per-role", "6", "--fuzz-pages-per-role", "6", "--seed", "7"],
      { shell: process.platform === "win32", env: { ...process.env, ERP_BASE_URL: "http://localhost:8099" } },
    );
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stderr }));
  });
  assert.equal(r.status, 0, r.stderr.slice(-800));
  const findings = JSON.parse(readFileSync(join("runs", RUN, "findings.json"), "utf8"));
  const titles = findings.map((f: any) => f.title).join("\n");
  assert.match(titles, /Link target returns HTTP 404: \/broken/);
  assert.match(titles, /Console error: boom in page A/);
  assert.match(titles, /Accessibility: Images must have alternative text/);
  assert.match(titles, /Slow page: \/slow took/);
  assert.match(titles, /Server error after submitting .* on \/form/);
  assert.equal(logoutVisits, 0, "logout links are never followed");
  // Grouping: the same problem seen as all three roles is one finding, not three.
  assert.equal(findings.filter((f: any) => /boom in page A/.test(f.title)).length, 1);

  const summary = JSON.parse(readFileSync(join("runs", RUN, "summary.json"), "utf8"));
  assert.equal(summary.config, "crawler");
  assert.equal(summary.spent_usd, 0);

  // Its findings replay like the agent's: the defects are present, so replays exit 1.
  for (const pattern of [/Accessibility: Images/, /Server error after submitting/, /Console error: boom/]) {
    const f = findings.find((x: any) => pattern.test(x.title));
    const spec = JSON.parse(readFileSync(join("runs", RUN, "replays", `${f.id}.json`), "utf8"));
    const res = await runReplay(spec);
    assert.equal(res.code, 1, `${f.title}: ${res.detail}`);
  }
});
