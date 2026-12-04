# Development and local runs

Running the agent on a laptop without the container, its flags, and the tests. Back to the [README](../README.md).

## Setup

Prerequisites: Docker Desktop, Node 24+, and ERPNext from [frappe_docker](https://github.com/frappe/frappe_docker) (`docker compose -f pwd.yml up -d`, which serves the site at http://localhost:8080 with `Administrator` / `admin`).

```bash
npm install
npx playwright install chromium
cp .env.example .env              # then add ANTHROPIC_API_KEY
```

`.env` holds the ERPNext URL, the three test accounts, the API key and `FRAPPE_DOCKER_DIR` (path to your frappe_docker checkout, used by the reset).

### Fix frappe_docker's real-time connection (once)
Out of the box, `pwd.yml` logs `Error connecting to socket.io: Invalid origin` on every page when browsing via `localhost:8080`: its nginx template rewrites the socket.io `Origin` to the internal site name, and the realtime server then calls back to the browser's origin, which it cannot reach. That noise would show up as a console error in every run of every configuration, so it is fixed before evaluating:

1. Copy `infra/frappe-nginx.conf.template` (one line changed: `Origin` is set from `$host`) into your frappe_docker folder and mount it in `pwd.yml` under the `frontend` service's `volumes`:
   `- ./frappe-nginx.conf.template:/templates/nginx/frappe.conf.template:ro`
2. Tell the realtime server where the app is, then restart it:
   `docker compose -f pwd.yml exec backend bench set-config -g webserver_host frontend`
   `docker compose -f pwd.yml exec backend bench set-config -g -p webserver_port 8080`
   `docker compose -f pwd.yml up -d --no-deps frontend && docker compose -f pwd.yml restart websocket`

Both changes live outside the database, so snapshot restores keep them.

### Build the clean baseline (once, on a freshly installed site)

```bash
npm run setup-baseline
```

This runs the setup wizard (company *Test co*, USD, US chart of accounts and taxes), adds fiscal year 2027, creates the three test users with exactly one role each, and creates *Test Customer* and *Test Item* with 10 units in *Finished Goods - TC*. It then verifies the result, including a role-permission matrix, and exits non-zero if anything is off. Re-running it is safe.

To make the reset work, save the result once as the `clean` snapshot: `npm run reset -- --save clean`.

### Reset between runs

```bash
npm run reset                      # restore "clean" (~45 s)
npm run reset -- --snapshot v1     # restore another snapshot, e.g. with seeded defects
npm run reset -- --save v1         # save the current state under a name
```

Snapshots are database dumps kept in the frappe_docker sites volume (`sites/baselines/<name>/`). Anything stored outside the database (files, site config) is not part of a snapshot.

## Running the agent

```bash
npm run agent -- --run-id dev/my_run --budget 0.60 --minutes 10
npm run agent -- --run-id dev/op_run --target openproject   # the second app
```

| Flag | Default | Meaning |
|---|---|---|
| `--run-id` | timestamp | Output folder under `runs/`. `dev/...` runs are git-ignored; evaluation runs are committed |
| `--target` | `erpnext` | App under test: `erpnext` or `openproject` (address, accounts, login form and brief per app, in `agent/config.ts`) |
| `--budget` | `5.00` | Hard spend cap in USD |
| `--minutes` | `25` | Wall-clock cap |
| `--max-steps` | `150` | Step cap |
| `--effort` | `high` | Model effort setting |
| `--task` | Milestone 1 task | What to do (the brief is always included) |
| `--headed` | off | Show the browser window, slowed down, for watching locally |
| `--overwrite` | off | Replace an existing run folder (refused otherwise) |
| `--config` | `agent` | `agent`, or `naive` (the spec's one-prompt baseline) |
| `--memory` | `cold` | `cold` = no memory; `warm` = read `memory/` and update it after the run ([D5](decisions.md#d5-memory-across-runs-2026-12-03)) |
| `--snapshot` | `unknown` | Which database snapshot the app was reset to (recorded for scoring) |

## The one-command stack in detail

Works the same on macOS (Intel or Apple Silicon), Linux and Windows. You need **Docker** (Docker Desktop, or Docker Engine with Compose v2.20+), about **8 GB of free RAM** for both apps, free ports **8080** and **8081**, and an **Anthropic API key**.

```bash
git clone <this repo> && cd WorkTrial
cp .env.example .env          # then put your key in ANTHROPIC_API_KEY=
docker compose run --rm agent
```

That one command:
1. builds the agent's image and starts **ERPNext** and **OpenProject** with the exact data the evaluation used (`targets/`). The **first start takes about 10-15 minutes**: ERPNext creates its site and OpenProject seeds itself. Later starts take about a minute.
2. waits until both apps answer their health checks,
3. resets ERPNext to snapshot `v1` (with the seeded defects), runs the agent once (at most **$5** and 25 minutes), and writes its report.

When it finishes it prints where the results are, on your machine under `runs/demo/<run>/`:
- `summary.html`: one-page summary for a QA lead (coverage, top findings, cost, what to test next)
- `index.html`: run viewer (findings with evidence, coverage, cost by phase and model, every step with its screenshot)
- `findings.json`, `trace.jsonl`, and `replays/` (each finding's replay: `docker compose run --rm agent npm run replay -- runs/demo/<run>/replays/F-001.json`)

Other runs with the same command:

```bash
docker compose run --rm agent npx tsx harness/demo.ts --target openproject     # the second app
docker compose run --rm agent npx tsx harness/demo.ts --snapshot v2            # ERPNext v2
docker compose run --rm agent npx tsx harness/eval.ts --plan eval/plan.json    # the full v1 evaluation (13 runs, ~$30, ~2 h)
```

The apps stay up for browsing at http://localhost:8080 (ERPNext, `Administrator` / `admin`) and http://localhost:8081 (OpenProject, `admin` / `Admin1234!`); the test accounts are in each brief. `docker compose down` stops everything; add `-v` to delete the apps' data too.

**How it fits together.** The root `compose.yaml` includes `targets/erpnext/compose.yaml` (frappe_docker's evaluation stack pinned to v16.61, plus the settings outside the database the evaluation relies on: server scripts, the socket.io fix) and `targets/openproject/compose.yaml` (17.9.7). Each target's `snapshots/` folder holds the database snapshots (`clean`, `v1`, `v2` for ERPNext; `clean`, `v1` for OpenProject), mounted into the app containers. The agent's container reaches the apps at `localhost:8080` / `:8081` like a laptop would (`harness/container-entry.ts` forwards those ports; OpenProject only answers to the host name it was set up with) and resets them between runs with `docker exec` through the Docker socket. The passwords and OpenProject's `SECRET_KEY_BASE` in these files protect a local, throwaway test stack only; the only real secret is your API key in `.env`, which never goes into the image.

## Tests

```bash
npm test     # 20 offline tests, ~40 s; uses local fake apps only, never a real target
```

They cover the browser layer (login, stable locators, explained errors), the tester tools (double submit, reload, tabs, slow-page timing, finish nudge), findings and replays (evidence, duplicates, exit codes 0/1/2, fallback), memory (evidence checks, staleness, caps) and scoring (key parsing, the outside-the-repo guard, every metric).

