# syntax=docker/dockerfile:1

FROM node:22-slim AS builder

WORKDIR /app

RUN corepack enable

# Copy workspace manifests and lockfile first for reproducible layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/chrome-extension/package.json apps/chrome-extension/package.json
COPY apps/landing-page/package.json apps/landing-page/package.json
COPY apps/stremio-addon/package.json apps/stremio-addon/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/subtitle-core/package.json packages/subtitle-core/package.json
COPY packages/subtitle-parser/package.json packages/subtitle-parser/package.json
COPY packages/subtitle-renderer/package.json packages/subtitle-renderer/package.json
COPY packages/subtitle-storage/package.json packages/subtitle-storage/package.json
COPY packages/subtitle-sync/package.json packages/subtitle-sync/package.json

RUN pnpm install --frozen-lockfile --ignore-scripts

# Copy only packages required to typecheck and bundle @subtitleme/stremio-addon
COPY packages/shared-types packages/shared-types
COPY packages/subtitle-core packages/subtitle-core
COPY packages/subtitle-parser packages/subtitle-parser
COPY apps/stremio-addon apps/stremio-addon

RUN pnpm --filter @subtitleme/stremio-addon build


# Install strictly locked production runtime dependencies from pnpm-lock.yaml (R329-08).
# Avoids `pnpm deploy --offline` which requires packument metadata not fetched during
# `pnpm install --frozen-lockfile` in clean Linux CI builders.
FROM node:22-slim AS prod-deps

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/chrome-extension/package.json apps/chrome-extension/package.json
COPY apps/landing-page/package.json apps/landing-page/package.json
COPY apps/stremio-addon/package.json apps/stremio-addon/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/subtitle-core/package.json packages/subtitle-core/package.json
COPY packages/subtitle-parser/package.json packages/subtitle-parser/package.json
COPY packages/subtitle-renderer/package.json packages/subtitle-renderer/package.json
COPY packages/subtitle-storage/package.json packages/subtitle-storage/package.json
COPY packages/subtitle-sync/package.json packages/subtitle-sync/package.json

RUN pnpm install --filter @subtitleme/stremio-addon... --prod --frozen-lockfile --ignore-scripts


FROM node:22-slim AS runner

WORKDIR /app/apps/stremio-addon

ENV NODE_ENV=production \
    SERVER_MODE=cloud \
    BIND_HOST=0.0.0.0 \
    PORT=7000

COPY --from=prod-deps --chown=node:node /app/package.json /app/package.json
COPY --from=prod-deps --chown=node:node /app/pnpm-workspace.yaml /app/pnpm-workspace.yaml
COPY --from=prod-deps --chown=node:node /app/node_modules /app/node_modules
COPY --from=prod-deps --chown=node:node /app/apps/stremio-addon/package.json /app/apps/stremio-addon/package.json
COPY --from=prod-deps --chown=node:node /app/apps/stremio-addon/node_modules /app/apps/stremio-addon/node_modules
COPY --from=builder --chown=node:node /app/apps/stremio-addon/dist/index.mjs /app/apps/stremio-addon/dist/index.mjs

USER node

EXPOSE 7000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '7000') + '/ready').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/index.mjs"]
