FROM node:22-alpine AS base
RUN corepack enable && apk add --no-cache curl
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/server/package.json ./apps/server/package.json
COPY apps/server/src ./apps/server/src
COPY apps/server/tsconfig.json ./apps/server/tsconfig.json
COPY infra ./infra
COPY api ./api
RUN pnpm install --frozen-lockfile --allow-build=esbuild --allow-build=@embedded-postgres/linux-x64 --allow-build=electron-winstaller && addgroup -S lume && adduser -S lume -G lume && mkdir -p /app/.data && chown -R lume:lume /app
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0
USER lume
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s CMD curl -fsS http://localhost:8787/healthz || exit 1
CMD ["sh", "-c", "cd apps/server && ../../node_modules/.bin/tsx src/db/migrate-cli.ts && ../../node_modules/.bin/tsx src/index.ts"]
