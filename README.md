# Research Library & Writing Workspace

A personal, searchable research library and writing environment, starting with
biblical studies, theology and the early Church. Source texts on the left,
your notes and writing on the right, with persistent citations linking them,
and an AI research assistant that only speaks from your library.

**Status: Phase 0 (architecture for review).** No application code yet.

- [Architecture & technical plan](docs/architecture.md)
- [Reference database schema](db/schema.sql)
- [Model validation scenarios](db/validation/scenarios.sql)

## Validate the data model

Requires PostgreSQL 16+ with the `pgvector` extension installed.

```bash
PGUSER=postgres db/validation/run.sh
```

It creates a throwaway database, loads the schema, runs 17 scenarios (55
assertions) covering cross-chapter ranges, cross-edition queries, page-break
citations, OCR corrections and re-anchoring, citation verification, search,
AI quote verification, offline sync, rights rules, AI routing and limits,
and row-level security, then drops the database.
