# Library importer (packages/importers): fetches public-domain and permitted
# texts, stores the originals, and loads them into the database.
# Run it on demand:  docker compose -f deploy/compose.yaml run --rm importer all
FROM node:22-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
RUN pnpm install --frozen-lockfile --prod --filter @rlw/importers...
WORKDIR /src/packages/importers
# Named volumes take this ownership when first created.
RUN mkdir -p /data/library && chown node:node /data/library
USER node
ENTRYPOINT ["node_modules/.bin/tsx", "src/cli.ts"]
