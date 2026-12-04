// The agent container's entry point: forwards localhost ports to the app containers, then runs the given command.
// The apps are reached at the same addresses as on a laptop (localhost:8080 / :8081), which OpenProject requires:
// it answers only to the host name it was configured with.
//   FORWARD="8080=frontend:8080,8081=openproject:80" npx tsx harness/container-entry.ts <command> [args...]
import { spawn } from "node:child_process";
import { connect, createServer } from "node:net";

const rules = (process.env.FORWARD ?? "")
  .split(",")
  .map((r) => r.trim())
  .filter(Boolean)
  .map((r) => {
    const m = r.match(/^(\d+)=([\w.-]+):(\d+)$/);
    if (!m) throw new Error(`Bad FORWARD rule "${r}" (expected 8080=host:port)`);
    return { listen: Number(m[1]), host: m[2], port: Number(m[3]) };
  });

await Promise.all(
  rules.map(
    (r) =>
      new Promise<void>((ready, fail) => {
        const server = createServer((client) => {
          const upstream = connect(r.port, r.host);
          client.pipe(upstream).pipe(client);
          const close = () => (client.destroy(), upstream.destroy());
          client.on("error", close);
          upstream.on("error", close);
        });
        server.on("error", fail);
        server.listen(r.listen, "127.0.0.1", () => ready());
      }),
  ),
);
if (rules.length) console.log(`Forwarding ${rules.map((r) => `localhost:${r.listen} -> ${r.host}:${r.port}`).join(", ")}`);

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) throw new Error("No command given");
const child = spawn(cmd, args, { stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
