# API server, migrations and admin CLI in one image.
# Build from the repository root:  docker build -f deploy/api.Dockerfile .
FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @rlw/api...
RUN pnpm --filter @rlw/api build \
 && pnpm --filter @rlw/api deploy --legacy --prod /out

FROM node:22-slim
ENV NODE_ENV=production MIGRATIONS_DIR=/app/db/migrations
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
COPY db/migrations ./db/migrations
# Named volumes take this ownership when first created.
RUN mkdir -p /data/library /data/models && chown node:node /data/library /data/models
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
