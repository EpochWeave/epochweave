# syntax=docker/dockerfile:1.7
# EpochWeave production images (WP-45). One build, three images:
#   server  the API, the worker, the console API and the schema service (same image, different commands)
#   proxy   Caddy with HTTPS, serving the web app and the console and forwarding /v1
#   backup  scheduled database backups with off-site copies
# Build from the repository root: docker compose -f infra/production/compose.yml build

# The logic engine, compiled to WebAssembly (the same file every server runs).
FROM rust:1-bookworm AS kernel
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src/libs/kernel/kernel-rs
COPY libs/kernel/kernel-rs/ ./
RUN cargo build --release --locked -p ew-kernel-wasm --target wasm32-unknown-unknown \
  && mkdir -p /out && cp target/wasm32-unknown-unknown/release/ew_kernel_wasm.wasm /out/ew-kernel.wasm

FROM node:24-bookworm-slim AS node-base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NX_NO_CLOUD=true NX_DAEMON=false CI=true
RUN corepack enable

# Everything built from source: server bundles, both web apps, and the modules as JavaScript.
FROM node-base AS build
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm nx run-many -t build -p api worker admin-api schema web admin --skip-nx-cache
# Real modules only (the fixture-* modules are for tests), built to src/module.mjs with the
# TypeScript removed, so the registry loads plain JavaScript.
RUN mkdir -p /out/modules \
  && for m in modules/*/; do n=$(basename "$m"); case "$n" in fixture-*) ;; *) cp -r "$m" /out/modules/ ;; esac; done \
  && rm -rf /out/modules/*/node_modules /out/modules/*/tests \
  && node tools/build/modules.mjs /out/modules \
  && find /out/modules -name '*.ts' -delete

# Runtime packages only.
FROM node-base AS prod-deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM node:24-bookworm-slim AS server
ENV NODE_ENV=production EW_KERNEL_PKG=/app/kernel MODULE_REGISTRY=modules CONNECTORS_DIR=connectors \
  CONNECTOR_LIBRARY_DIR=connectors/library NODE_OPTIONS=--enable-source-maps
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /src/dist/apps/api ./dist/apps/api
COPY --from=build /src/dist/apps/worker ./dist/apps/worker
COPY --from=build /src/dist/apps/admin-api ./dist/apps/admin-api
COPY --from=build /src/dist/apps/schema ./dist/apps/schema
COPY --from=build /out/modules ./modules
COPY connectors ./connectors
COPY --from=kernel /out/ew-kernel.wasm ./kernel/ew-kernel.wasm
USER node
CMD ["node", "dist/apps/api/main.mjs"]

FROM caddy:2 AS proxy
COPY infra/production/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/dist/apps/web /srv/web
COPY --from=build /src/dist/apps/admin /srv/admin

FROM postgres:17-bookworm AS backup
RUN apt-get update && apt-get install -y --no-install-recommends rclone curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY tools/ops/backup.sh tools/ops/restore.sh tools/ops/restore-files.sh tools/ops/backup-loop.sh /opt/ew/
RUN chmod +x /opt/ew/*.sh
ENTRYPOINT []
CMD ["/opt/ew/backup-loop.sh", "loop"]
