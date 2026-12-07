# Scroll & Quill

*Read · Research · Write.*

A personal, searchable research library and writing environment, starting with
biblical studies, theology and the early Church. Source texts on the left,
your notes and writing on the right, with persistent citations linking them,
and an AI research assistant that only speaks from your library.

**Status: Phase 1, milestone 1.0b (offline-first writing).** Notes and
sermons are written on the device and sync between devices, including edits
made offline on two devices at once. The reader and text imports come next.

- [Architecture & technical plan](docs/architecture.md)
- [Operations: deploy, back up, restore](docs/operations.md)
- [Database migrations](db/migrations) (the schema's source of truth)
- [Model validation scenarios](db/validation/scenarios.sql)

## Layout

```
apps/api        Fastify API (sign-in, sessions, routes)
apps/web        React + Vite web app
packages/core   shared domain logic (anchors, offsets, Bible references)
packages/db     migration runner, Kysely client, generated table types
packages/importers  Bible (USFM) and CCEL (ThML) importers, source catalogue with rights
db/migrations   numbered SQL migrations
db/validation   data-model validation scenarios
deploy/         Docker Compose stack for the server (Caddy, API, Postgres)
scripts/        backup and restore
```

## Development

Requires Node 22, pnpm 10 (`corepack enable`), and PostgreSQL 16 with the
`pgvector` extension.

1. Create the two database roles and the database:

   ```bash
   sudo -u postgres psql -c "create role rlw_owner login superuser password 'rlw_owner_dev'" -c "create role rlw_app login password 'rlw_app_dev'" -c "create database rlw owner rlw_owner"
   ```

   `rlw_owner` owns the schema and runs migrations. The API connects as
   `rlw_app`, which is not a table owner, so row-level security always applies.

2. Install, configure and migrate:

   ```bash
   pnpm install
   ```

   ```bash
   cp .env.example .env
   ```

   ```bash
   pnpm db:migrate
   ```

3. Create your account (there is no public sign-up):

   ```bash
   pnpm create-owner --email you@example.org --name "Your Name"
   ```

4. Run the API and the web app, then open http://localhost:5173:

   ```bash
   pnpm dev
   ```

### Checks

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

`pnpm test` includes API integration tests that create and drop their own
database, using `TEST_DATABASE_ADMIN_URL` and `TEST_APP_PASSWORD` from `.env`.
They are skipped if those are not set.

### Browser test (two devices, offline)

With the API running and the web app built and served (`pnpm build`, then
`pnpm --filter @rlw/web preview --port 5173`), and an owner account:

```bash
E2E_EMAIL=you@example.org E2E_PASSWORD='your password' pnpm --filter @rlw/web e2e
```

### Changing the schema

Add the next numbered file to `db/migrations` (never edit an applied one; the
runner refuses changed checksums), then:

```bash
pnpm db:migrate && pnpm db:codegen
```

Commit the regenerated `packages/db/src/generated.ts`. CI fails if it is stale.

### Validate the data model

```bash
PGUSER=rlw_owner PGPASSWORD=rlw_owner_dev PGHOST=localhost pnpm db:validate
```

It applies every migration to a throwaway database, runs 17 scenarios (55
assertions) covering cross-chapter ranges, cross-edition queries, page-break
citations, OCR corrections and re-anchoring, citation verification, search,
AI quote verification, offline sync, rights rules, AI routing and limits,
and row-level security, then drops the database.
