import "dotenv/config";

export const BASE_URL = process.env.ERP_BASE_URL ?? "http://localhost:8080";
export const MODEL_ID = process.env.AGENT_MODEL ?? "claude-sonnet-5-5";

export type Role = "sales" | "stock" | "accounts";

function account(prefix: string) {
  const user = process.env[`ERP_${prefix}_USER`];
  const password = process.env[`ERP_${prefix}_PASSWORD`];
  if (!user || !password) throw new Error(`Missing ERP_${prefix}_USER / ERP_${prefix}_PASSWORD in .env`);
  return { user, password };
}

export const ACCOUNTS: Record<Role, { user: string; password: string }> = {
  sales: account("SALES"),
  stock: account("STOCK"),
  accounts: account("ACCOUNTS"),
};
