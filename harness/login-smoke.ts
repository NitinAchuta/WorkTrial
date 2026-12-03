// Smoke check: the agent's own browser code logs in as every role of a target.
//   npx tsx harness/login-smoke.ts [--target openproject]
import { BrowserSessions } from "../agent/browser.js";
import { BASE_URL, ROLES, TARGET_NAME } from "../agent/config.js";

const b = new BrowserSessions();
await b.start({ headed: false });
try {
  for (const r of ROLES) {
    const t0 = Date.now();
    await b.login(r);
    console.log(`${TARGET_NAME} ${r} -> ${b.page().url().replace(BASE_URL, "")} (${Date.now() - t0} ms)`);
  }
  console.log("snapshot chars:", (await b.snapshot("full")).length);
} finally {
  await b.close();
}
