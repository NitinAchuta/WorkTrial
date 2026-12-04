// Resets the app under test to a saved snapshot: ERPNext through harness/reset.ts, OpenProject through its snapshot script.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const OPENPROJECT_DIR = resolve(process.env.OPENPROJECT_DIR ?? "../../OpenProject");

// Returns the exit status (0 = restored).
export function resetTarget(target: string, snapshot: string): number | null {
  if (target === "erpnext")
    return spawnSync("npx", ["tsx", "harness/reset.ts", "--snapshot", snapshot], { stdio: "inherit", shell: process.platform === "win32" }).status;
  if (target === "openproject")
    return spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "snapshot.ps1", "-Restore", snapshot], { stdio: "inherit", cwd: OPENPROJECT_DIR }).status;
  throw new Error(`No reset for target "${target}"`);
}
