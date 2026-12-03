// A tiny local web app for tests: a login form plus whatever pages a test defines. Never touches a real target.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FAKE_PORT = 8099;
export type Page = (req: IncomingMessage) => string | { status: number; body: string } | Promise<string | { status: number; body: string }>;

export const html = (body: string) => `<!doctype html><html><head><title>Fake</title></head><body>${body}</body></html>`;
const LOGIN = html(`<form action="/desk"><label>Email <input name=e></label><label>Password <input name=p type=password></label><button>Continue</button></form>`);

export async function startFakeApp(pages: Record<string, Page>): Promise<Server> {
  const server = createServer(async (req, res) => {
    const path = req.url!.split("?")[0];
    if (path === "/login") return res.end(LOGIN);
    const page = pages[path];
    if (!page) {
      res.statusCode = 404;
      return res.end("not found");
    }
    const out = await page(req);
    res.setHeader("Content-Type", "text/html");
    if (typeof out === "string") return res.end(out);
    res.statusCode = out.status;
    res.end(out.body);
  });
  await new Promise<void>((r) => server.listen(FAKE_PORT, r));
  // The browser keeps idle connections open; close them too, or the test process never exits.
  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    server.closeAllConnections();
    return close(cb);
  }) as typeof server.close;
  return server;
}

export const tempDir = (name: string) => mkdtempSync(join(tmpdir(), `qa-test-${name}-`));

// Finds the ref of the first snapshot line containing `needle` (refs may be prefixed, e.g. f1e3).
export const refOf = (snapshot: string, needle: string) => {
  const line = snapshot.split("\n").find((l) => l.includes(needle));
  const m = line?.match(/\[ref=([a-z0-9]+)\]/);
  if (!m) throw new Error(`No element matching ${needle} in snapshot`);
  return m[1];
};
