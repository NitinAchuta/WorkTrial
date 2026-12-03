import "dotenv/config";

export const BASE_URL = process.env.ERP_BASE_URL ?? "http://localhost:8080";

// Right after a snapshot restore ERPNext drops some connections for a short while; retry those (not HTTP errors).
async function fetchRetry(url: string, init: RequestInit, attempts = 6): Promise<Response> {
  for (let i = 1; ; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (i >= attempts) throw e;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

// Minimal ERPNext REST client with a cookie session. Used by the harness only
// (setup, reset checks, scoring), never by the agent, which stays black-box.
export class Erp {
  private cookie = "";

  static async login(user: string, password: string) {
    const erp = new Erp();
    const res = await fetchRetry(`${BASE_URL}/api/method/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usr: user, pwd: password }),
    });
    if (!res.ok) throw new Error(`Login failed for ${user}: HTTP ${res.status}`);
    erp.cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return erp;
  }

  async call<T = any>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    const res = await fetchRetry(`${BASE_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: this.cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new ErpError(res.status, `${method} ${path} -> HTTP ${res.status}: ${serverMessage(text)}`);
    return JSON.parse(text);
  }

  async get(doctype: string, name: string) {
    return (await this.call("GET", `/api/resource/${enc(doctype)}/${enc(name)}`)).data;
  }

  async exists(doctype: string, name: string) {
    try {
      await this.get(doctype, name);
      return true;
    } catch (e) {
      if (e instanceof ErpError && e.status === 404) return false;
      throw e;
    }
  }

  async list(doctype: string, filters: Record<string, unknown> = {}, fields = ["name"]) {
    const q = new URLSearchParams({ filters: JSON.stringify(filters), fields: JSON.stringify(fields), limit_page_length: "0" });
    return (await this.call("GET", `/api/resource/${enc(doctype)}?${q}`)).data as any[];
  }

  async insert(doc: Record<string, unknown>) {
    return (await this.call("POST", `/api/resource/${enc(String(doc.doctype))}`, doc)).data;
  }

  // Save then submit as two calls, the way the web UI does.
  async insertAndSubmit(doc: Record<string, unknown>) {
    const saved = await this.insert(doc);
    await this.call("POST", "/api/method/frappe.client.submit", { doc: saved });
    return this.get(saved.doctype, saved.name);
  }

  async method<T = any>(dotted: string, args: Record<string, unknown> = {}) {
    return (await this.call<{ message: T }>("POST", `/api/method/${dotted}`, args)).message;
  }
}

export class ErpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const enc = encodeURIComponent;

function serverMessage(body: string) {
  try {
    const j = JSON.parse(body);
    const msgs = j._server_messages ? JSON.parse(j._server_messages).map((m: string) => JSON.parse(m).message) : [];
    return msgs.join(" | ") || j.exception || j.exc_type || body.slice(0, 300);
  } catch {
    return body.slice(0, 300);
  }
}
