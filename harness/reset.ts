// Restores ERPNext to a saved database snapshot, so every run starts from the same state.
//   npx tsx harness/reset.ts                 restore "clean" (the brief's starting data)
//   npx tsx harness/reset.ts --snapshot v1   restore another saved snapshot
//   npx tsx harness/reset.ts --save v1       save the current state as snapshot "v1"
// Snapshots live in the frappe_docker sites volume (sites/baselines/<name>/database.sql.gz).
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: { snapshot: { type: "string", default: "clean" }, save: { type: "string" } },
});

const FRAPPE_DOCKER_DIR = resolve(process.env.FRAPPE_DOCKER_DIR ?? "../../ERPNext/frappe_docker");
const SITE = "frontend";

// In the agent's container there is no frappe_docker folder, so it names the backend container directly.
const BACKEND_CONTAINER = process.env.RESET_BACKEND_CONTAINER;

function backend(script: string) {
  if (BACKEND_CONTAINER) return execFileSync("docker", ["exec", BACKEND_CONTAINER, "bash", "-c", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return execFileSync("docker", ["compose", "-f", "pwd.yml", "exec", "-T", "backend", "bash", "-c", script], {
    cwd: FRAPPE_DOCKER_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const name = args.save ?? args.snapshot!;
if (!/^[\w-]+$/.test(name)) throw new Error(`Invalid snapshot name: ${name}`);
const path = `sites/baselines/${name}/database.sql.gz`;
const started = Date.now();
// Restoring takes ~45 s with no output, so say so up front rather than look hung.
console.log(args.save ? `Saving current state as snapshot "${name}"...` : `Restoring snapshot "${name}" (takes about 45 s)...`);

if (args.save) {
  backend(`set -e
    bench --site ${SITE} backup >/dev/null 2>&1
    mkdir -p sites/baselines/${name}
    cp "$(ls -t sites/${SITE}/private/backups/*-database.sql.gz | head -1)" ${path}`);
  console.log(`Saved current state as snapshot "${name}".`);
} else {
  backend(`set -e
    test -f ${path} || { echo "No snapshot named ${name}" >&2; exit 1; }
    bench --site ${SITE} restore ${path} --db-root-username root --db-root-password admin >/dev/null 2>&1
    bench --site ${SITE} clear-cache >/dev/null 2>&1`);
  await waitUntilServing();
  console.log(`Restored snapshot "${name}" in ${Math.round((Date.now() - started) / 1000)}s.`);
}

// Right after a restore the web server can drop connections for a while; a run must not start until it answers.
// (The harness API client also retries dropped connections, since a ping can pass before logins do.)
async function waitUntilServing(maxMs = 180_000) {
  const base = process.env.ERP_BASE_URL ?? "http://localhost:8080";
  const deadline = Date.now() + maxMs;
  let ok = 0;
  while (Date.now() < deadline) {
    const up = await fetch(`${base}/api/method/ping`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
    ok = up ? ok + 1 : 0;
    if (ok >= 3) return; // three answers in a row, not one lucky one
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`ERPNext did not answer within ${maxMs / 1000}s after the restore`);
}
