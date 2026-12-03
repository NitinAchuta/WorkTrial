// Drives the real agent tools step by step (as the model would) against the fake app.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BrowserSessions } from "../agent/browser.js";
import { FindingStore } from "../agent/findings.js";
import { FinishGate, StepRecorder, buildTools, type Remaining } from "../agent/tools.js";
import { tempDir } from "./fake-app.js";

export async function toolDriver(name: string, remaining: Remaining = { usd: 3, minutes: 25, budgetShare: 1, timeShare: 1 }, journeys: string[] = []) {
  const dir = tempDir(name);
  mkdirSync(join(dir, "shots"), { recursive: true });
  const browser = new BrowserSessions();
  await browser.start();
  const rec = new StepRecorder();
  const findings = new FindingStore(dir);
  const gate = new FinishGate();
  const tools: any = buildTools(browser, rec, join(dir, "shots"), findings, gate, () => remaining, journeys);
  let step = 0;
  const call = async (tool: string, input: Record<string, unknown> = {}): Promise<string> => {
    rec.step = ++step;
    return tools[tool].execute({ phase: "journey", intent: "test", ...input });
  };
  return { dir, browser, rec, findings, gate, call, close: () => browser.close() };
}
