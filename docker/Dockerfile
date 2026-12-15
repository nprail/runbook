# syntax=docker/dockerfile:1.7
# Runbook: one image with the API server and the built web app.
# Build from the repo root:  docker build -f docker/Dockerfile .

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/config/package.json packages/config/
COPY packages/contract/package.json packages/contract/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build -w @runbook/server && npm run build -w @runbook/web

# Production dependencies of the server only. Workspace packages are bundled
# into dist by esbuild, so their links are dropped.
FROM node:${NODE_VERSION}-slim AS deps
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/config/package.json packages/config/
COPY packages/contract/package.json packages/contract/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev -w @runbook/server --include-workspace-root=false \
 && rm -rf node_modules/@runbook

FROM node:${NODE_VERSION}-slim AS runtime
ARG VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIR=/app/web \
    RUNBOOK_VERSION=${VERSION}
WORKDIR /app
COPY --from=build /src/apps/server/package.json ./package.json
COPY --from=deps /src/node_modules ./node_modules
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
