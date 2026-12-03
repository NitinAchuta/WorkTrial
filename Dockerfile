# The QA agent in a container: Node, Playwright's browsers, and the Docker CLI so it can reset ERPNext between runs.
FROM mcr.microsoft.com/playwright:v1.65.2-noble

# Docker CLI only (no daemon): resets run `docker exec` against the ERPNext backend through the host's socket.
ADD https://download.docker.com/linux/static/stable/x86_64/docker-27.5.1.tgz /tmp/docker.tgz
RUN tar -xzf /tmp/docker.tgz -C /tmp && mv /tmp/docker/docker /usr/local/bin/docker && rm -rf /tmp/docker /tmp/docker.tgz

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

# The apps run on the host; inside the container "localhost" is the container itself.
ENV ERP_BASE_URL=http://host.docker.internal:8080 \
    RESET_BACKEND_CONTAINER=frappe_docker-backend-1

ENTRYPOINT ["npx", "tsx"]
CMD ["harness/eval.ts", "--plan", "eval/plan.json"]
