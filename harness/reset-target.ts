// Resets the app under test to a saved snapshot: ERPNext through harness/reset.ts, OpenProject here (same steps as
// the setup's snapshot.ps1, but through `docker exec`, so it works on any OS and inside the agent's container).
import { execFileSync, spawnSync } from "node:child_process";

// The container's name: the bundled stack names it worktrial-openproject (see targets/openproject/compose.yaml).
const OPENPROJECT_CONTAINER = process.env.OP_CONTAINER ?? "openproject-openproject-1";
// Where the snapshots are inside the container: the bundled stack mounts them at /snapshots; the original setup kept
// them in the assets volume.
const SNAPSHOT_DIR = process.env.OP_SNAPSHOT_DIR ?? "/var/openproject/assets/snapshots";

// Returns the exit status (0 = restored).
export function resetTarget(target: string, snapshot: string): number | null {
  if (target === "erpnext")
    return spawnSync("npx", ["tsx", "harness/reset.ts", "--snapshot", snapshot], { stdio: "inherit", shell: process.platform === "win32" }).status;
  if (target === "openproject") return resetOpenProject(snapshot);
  throw new Error(`No reset for target "${target}"`);
}

function resetOpenProject(name: string): number {
  if (!/^[\w-]+$/.test(name)) throw new Error(`Invalid snapshot name: ${name}`);
  const file = `${SNAPSHOT_DIR}/${name}.dump`;
  const started = Date.now();
  console.log(`Restoring OpenProject snapshot "${name}"...`);
  // The script goes in on stdin, so no shell on this side has to quote it.
  const inContainer = (script: string) =>
    execFileSync("docker", ["exec", "-i", OPENPROJECT_CONTAINER, "bash", "-s"], { input: script, stdio: ["pipe", "inherit", "inherit"] });
  try {
    inContainer(`set -e
test -f ${file} || { echo "No snapshot named ${name}" >&2; exit 1; }
su postgres -c "psql -q -d postgres -c \\"select pg_terminate_backend(pid) from pg_stat_activity where datname='openproject' and pid<>pg_backend_pid()\\" >/dev/null"
su postgres -c "dropdb --force openproject && createdb -O openproject openproject"
su postgres -c "$PGBIN/pg_restore --no-owner --role=openproject -d openproject ${file}"
`);
    // Cached settings and permissions would otherwise outlive the restore.
    inContainer("cd /app && bundle exec rails runner 'Rails.cache.clear' >/dev/null 2>&1\n");
  } catch {
    return 1;
  }
  console.log(`Restored OpenProject snapshot "${name}" in ${Math.round((Date.now() - started) / 1000)}s.`);
  return 0;
}
