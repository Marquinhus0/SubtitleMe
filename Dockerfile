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

# Assemble standalone runtime directory with ZERO workspace:* links or devDependencies
RUN mkdir -p /app/standalone/dist \
  && cp apps/stremio-addon/dist/index.mjs /app/standalone/dist/index.mjs \
  && node -e "const fs=require('fs');const pkg=JSON.parse(fs.readFileSync('apps/stremio-addon/package.json','utf8'));const out={name:pkg.name,version:pkg.version,private:true,type:'module',engines:{node:'>=22.0.0'},scripts:{start:'node dist/index.mjs'},dependencies:{'stremio-addon-sdk':pkg.dependencies['stremio-addon-sdk'],'pg':pkg.dependencies['pg']},overrides:{router:{'path-to-regexp':'0.1.13'},'external-editor':{tmp:'0.2.7'}}};fs.writeFileSync('/app/standalone/package.json',JSON.stringify(out,null,2)+'\n');" \
  && cd /app/standalone \
  && npm install --omit=dev --no-audit --no-fund --ignore-scripts


FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
    SERVER_MODE=cloud \
    BIND_HOST=0.0.0.0 \
    PORT=7000

COPY --from=builder --chown=node:node /app/standalone /app

USER node

EXPOSE 7000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '7000') + '/ready').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/index.mjs"]
