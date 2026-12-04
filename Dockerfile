# The QA agent in a container: Node, Playwright's browsers, and the Docker CLI so it can reset the apps between runs.
# Built and started by the repo's compose.yaml together with both apps (see README, "Run it").
FROM mcr.microsoft.com/playwright:v1.65.2-noble

# Docker CLI only (no daemon), for `docker exec` resets through the host's socket. Multi-arch, so this also builds on
# ARM machines (Apple Silicon).
COPY --from=docker:27-cli /usr/local/bin/docker /usr/local/bin/docker

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

# The apps are reached as on a laptop: container-entry forwards localhost:8080 / :8081 to the app containers.
ENV ERP_BASE_URL=http://localhost:8080 \
    OP_BASE_URL=http://localhost:8081 \
    FORWARD=8080=frontend:8080,8081=openproject:80 \
    RESET_BACKEND_CONTAINER=worktrial-erpnext-backend \
    OP_CONTAINER=worktrial-openproject \
    OP_SNAPSHOT_DIR=/snapshots

ENTRYPOINT ["npx", "tsx", "harness/container-entry.ts"]
CMD ["demo"]
