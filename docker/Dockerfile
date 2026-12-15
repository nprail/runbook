# syntax=docker/dockerfile:1.7
# Runbook: one image with the API server and the built web app.
# Build from the repo root:  docker build -f docker/Dockerfile .

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-slim AS build
ENV CI=true
RUN npm install -g pnpm@12.29.0
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/config/package.json packages/config/
COPY packages/contract/package.json packages/contract/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @runbook/server build && pnpm --filter @runbook/web build
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm --filter @runbook/server deploy --prod /out

FROM node:${NODE_VERSION}-slim AS runtime
ARG VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIR=/app/web \
    RUNBOOK_VERSION=${VERSION}
WORKDIR /app
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/web/dist ./web
# `docker compose exec runbook node cli reset-password you@example.org`
RUN printf "import './dist/cli.js';\n" > cli.js \
 && mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/index.js"]
