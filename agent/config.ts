// Settings for the app under test, chosen with --target (or AGENT_TARGET): address, accounts per role, login form, brief.
import "dotenv/config";

export const MODEL_ID = process.env.AGENT_MODEL ?? "claude-sonnet-5-5";

// Role names come from the target (e.g. sales/stock/accounts for ERPNext, pm/dev/viewer for OpenProject).
export type Role = string;
type Account = { user: string; password: string };
type Target = {
  baseUrl: string;
  brief: string;
  accounts: Record<Role, Account>;
  // Accessible names on the login page; submit is a button name, or null to press Enter in the password field.
  login: { user: string; password: string; submit: string | null };
};

function account(prefix: string): Account {
  const user = process.env[`${prefix}_USER`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!user || !password) throw new Error(`Missing ${prefix}_USER / ${prefix}_PASSWORD in .env`);
  return { user, password };
}

const TARGETS: Record<string, () => Target> = {
  erpnext: () => ({
    baseUrl: process.env.ERP_BASE_URL ?? "http://localhost:8080",
    brief: "target/brief.md",
    accounts: { sales: account("ERP_SALES"), stock: account("ERP_STOCK"), accounts: account("ERP_ACCOUNTS") },
    login: { user: "Email", password: "Password", submit: "Continue" },
  }),
  openproject: () => ({
    baseUrl: process.env.OP_BASE_URL ?? "http://localhost:8081",
    brief: "target/openproject-brief.md",
    accounts: { pm: account("OP_PM"), dev: account("OP_DEV"), viewer: account("OP_VIEWER") },
    login: { user: "Username", password: "Password", submit: null },
  }),
};

// Read from the command line at import time, so every entry point (agent, crawler, replay) agrees on the target.
const argv = process.argv;
// The last --target wins, as with parseArgs.
const fromArgv = argv.flatMap((a, i) => (a.startsWith("--target=") ? [a.slice(9)] : a === "--target" && argv[i + 1] ? [argv[i + 1]] : [])).at(-1);
export const TARGET_NAME = fromArgv ?? process.env.AGENT_TARGET ?? "erpnext";
if (!TARGETS[TARGET_NAME]) throw new Error(`Unknown target "${TARGET_NAME}". Known: ${Object.keys(TARGETS).join(", ")}`);
const target = TARGETS[TARGET_NAME]();

export const BASE_URL = target.baseUrl;
export const BRIEF_PATH = target.brief;
export const ACCOUNTS = target.accounts;
export const LOGIN_FORM = target.login;
export const ROLES = Object.keys(ACCOUNTS) as [Role, ...Role[]];
