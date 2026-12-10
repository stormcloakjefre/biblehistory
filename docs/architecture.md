# Research Library & Writing Workspace — Phase 0 Architecture

Status: **accepted (Phase 0 merged); revision 5** (Phase 1 under way: §7). It includes the owner's
decisions: cheap and reliable hosting; public-domain and properly attributed
open-licence texts only; Groq's free tier first, then Claude Haiku within a
per-user monthly limit; offline reading by download and offline writing
always; a single user now, with gated, private, invitation-only workspaces
later; personal document uploads; laptop + iPad, with a clean full-screen
mode for preaching from the iPad; a $2/month AI limit; and CCEL texts used
under CCEL's non-profit terms. The schema lives in
[`db/migrations/`](../db/migrations/) (it began as `db/schema.sql`, now
migration 0001), and
[`db/validation/scenarios.sql`](../db/validation/scenarios.sql) shows that the
source-location, citation and offline-sync model holds up under the hard cases
(17 scenarios, 55 checks, all passing on PostgreSQL 16 + pgvector).

---

## 0. Summary

| Decision | Recommendation |
|---|---|
| Shape | **Installable web app (PWA)**: desktop-first, single pane on mobile. Works offline: **writing always**, reading for any source you download. |
| Hosting | One small VPS (≈ $5–7/month) running Docker Compose, with nightly off-site backups. Offline-first means a server outage never stops you working. |
| Language | TypeScript end-to-end (UI, API, shared domain library). Python only for the document-ingestion worker (Phase 3). |
| Database | **PostgreSQL 16** on the server as the single system of record: relational data, full-text search, trigram fuzzy search, vector search (pgvector), job queue. **SQLite (WASM)** on each device holds your notes, writing and downloaded sources. |
| Sync | Per-user change log (pull since the last revision) + queued offline writes. Document bodies use **Yjs** so offline edits on two devices merge. |
| Files | Content-addressed (`sha256/…`), originals immutable. Local disk on the VPS behind an S3-style interface, backed up off-site. |
| Editor | ProseMirror (via Tiptap). Citations are inline nodes that hold only a `citationId`. |
| Location model | **Edition → Passage → (passage, code-point offset) ranges = Anchor.** Every highlight, bookmark, citation, note link and AI evidence item points to an Anchor. |
| AI | **Groq's free tier first; when its limits are hit, Claude Haiku 5.5 within a per-user monthly limit** set by you (§6.6). Free local embedding model. The server checks every quotation before the UI shows it, whichever model wrote it. |
| Corpus | **Public domain, plus open-licence texts with legally correct attribution** (§4.5). Rights rules are enforced by the database. |
| Users | You alone for now. Later: **invitation-only, private workspaces**. Users share nothing except the read-only base library (§2.4). |
| Uploads | Each user can add their own documents (PDF, EPUB, HTML, text) to a **private** shelf of their library (§4.6). |
| Separation | Five Postgres schemas: `core`, `library` (source of truth), `study` (reading layer), `writing` (user's words), `ai`. |

The most important property of the design: **a user can only ever point at
words that exist in a specific edition, and the system knows when those words
change.**

---

## 1. The existing repository

The repository `stormcloakjefre/biblehistory` was **empty** at the start of
this work: no commits, no default-branch content, no existing stack. There is
nothing to migrate or stay compatible with, so every recommendation below is a
fresh choice. That freedom also means the first Phase 1 task is project
scaffolding (§7).

Phase 0 added only the following (`db/schema.sql` has since become
`db/migrations/0001_initial_schema.sql`; §2.3 shows the Phase 1 layout):

```
docs/architecture.md          this document
db/schema.sql                 reference schema (Postgres 16 + pgvector)
db/validation/scenarios.sql   17 scenarios / 55 assertions against the schema
db/validation/run.sh          runs them in a throwaway database
README.md
```

---

## 2. Recommended architecture

### 2.1 Shape

```
 ┌──────────────────────── Device: installable PWA (desktop-first) ─────────────┐
 │  Source reader (virtualised passages | pdf.js page view)   │  Editor (Tiptap │
 │  CSS Custom Highlight API overlays                         │  + Yjs)         │
 │                    shared @app/core: anchors, refs, citation formatting       │
 │  Local SQLite (WASM, OPFS): notes, writing, highlights, bookmarks, progress,  │
 │  downloaded editions + FTS5 search · outbox of offline changes · service worker│
 └───────────────────────────────┬─────────────────────────────────────────────┘
                                 │ HTTPS when online: sync (pull/push), search, AI
 ┌───────────────────────────────▼─────────────────────────────────────────────┐
 │ API server (Node/TypeScript)                                                  │
 │  auth · library · study · writing · search · ai (provider adapters)           │
 └──────┬───────────────────────────┬───────────────────────────┬──────────────┘
        │ SQL (RLS: app.user_id)    │ storage API               │ LLM APIs
 ┌──────▼──────────────┐   ┌────────▼────────┐        ┌─────────▼─────────┐
 │ PostgreSQL 16       │   │ File store (disk│        │ Pluggable provider│
 │ + pgvector, pg_trgm │   │ + off-site copy)│        │ Groq free → Haiku │
 │ + job queue tables  │   │ originals, hOCR │        └───────────────────┘
 └──────▲──────────────┘   └────────▲────────┘
        │ jobs                      │
 ┌──────┴───────────────────────────┴──────┐
 │ Workers: ingestion (Python: PyMuPDF,     │
 │ OCRmyPDF/Tesseract, EPUB), indexing,     │
 │ embedding, re-anchoring                  │
 └──────────────────────────────────────────┘
```

### 2.2 Stack and rationale

| Layer | Choice | Why | Rejected alternatives |
|---|---|---|---|
| UI | React + Vite SPA, TypeScript | The app is one long-lived interactive workspace behind a login. SSR adds complexity without benefit. | Next.js (server components get in the way of a stateful split-pane app); Svelte (smaller editor ecosystem) |
| Panes | `react-resizable-panels` | Resizable, collapsible, persisted layout. Mobile collapses to tabs. | — |
| Editor | Tiptap / ProseMirror | Schema-driven documents, custom inline nodes (citations, links), stable block ids, JSON storage, mature footnote patterns. | Lexical (viable, less mature for footnotes); Markdown-only (loses citation objects) |
| Reader highlights | CSS Custom Highlight API (`CSS.highlights`) | Paints arbitrary ranges without mutating the DOM, so overlapping highlights never fight over `<span>` nesting. Shipped in all current engines; a `<mark>` fallback is easy. | Wrapping text in spans (breaks on overlaps) |
| PDF view | pdf.js, with our own text layer for OCR pages | Shows the original page image. Highlights are drawn from stored line boxes. | — |
| API | Node 22 + Fastify (or Hono), Zod-validated routes | Same language as the client, so anchor and reference code is shared rather than written twice. | Separate Python API (two domain models) |
| Queries / migrations | Plain SQL migrations (`db/migrations`, own small runner) + Kysely, with types generated from the live schema (`kysely-codegen`) | The schema depends on triggers, RLS policies, generated columns, exclusion constraints and security-definer functions, which no ORM schema DSL expresses fully. Writing migrations in SQL keeps the SQL the source of truth; generating types from it means queries are still type-checked, and CI fails if the types fall behind. | Drizzle (the Phase 0 pick: would have meant keeping a second TS copy of the schema in step with the SQL); Prisma (weak at Postgres-specific features used here) |
| Database | PostgreSQL 16 + pgvector + pg_trgm + unaccent + btree_gist | One store to back up. Transactional consistency between text, annotations and indexes. Full-text and vector search are good enough for a personal library (§5). | SQLite (weaker concurrency and RLS; reasonable for a future offline mode); separate search engine on day one (another moving part) |
| Jobs | Postgres-backed queue (`pg-boss` or `graphile-worker`) | No Redis. Jobs commit atomically with the data they produce. | BullMQ/Redis |
| Ingestion | Python worker: PyMuPDF, OCRmyPDF + Tesseract 5 (`eng`, `grc`, `lat`, `heb`), `ebooklib`, `lxml` | The PDF/OCR/EPUB ecosystem is far stronger in Python. It talks to the API only through the database and object storage. | Node PDF libraries (weaker text geometry) |
| Auth | Own minimal server-side sessions: argon2id passwords, a random cookie token stored only as a SHA-256 hash, sliding 30-day expiry, sign-in rate limit. The app's DB role reaches credentials and sessions only through security-definer functions. Passkeys and TOTP later. | Private data, no third-party identity store. With one owner and invite-only members, a library's sign-up, OAuth and email flows are surface without benefit, and its tables would sit outside the RLS model. | Better Auth (the Phase 0 pick; reconsider when passkeys arrive); hosted auth (one more processor of personal data) |
| Offline store | SQLite compiled to WASM, persisted in the Origin Private File System | Same query model as the server, FTS5 for offline search, handles a few hundred MB comfortably. | IndexedDB + a JS search index (works, but two data models) |
| Sync | Own change-log sync (§2.5) + Yjs for document bodies (Tiptap's Yjs extension) | One user, a few devices: a small explicit protocol is easier to reason about than a sync service to run on a $5 server. | PowerSync / ElectricSQL / Zero (good products; another service to host; reconsider if multi-user collaboration arrives) |
| Hosting | One small VPS (≈ $5–7/month class: Hetzner, DigitalOcean, Vultr), Docker Compose: Caddy (automatic HTTPS) + API + Postgres + worker | Cheapest reliable option at this size. The library (all ANF/NPNF + several Bibles + embeddings) is a few GB, beyond most free database tiers. | Free managed tiers (too small; some pause when idle); managed Postgres (reliable but 3× the cost) |

### 2.3 Repository layout (Phase 1)

```
apps/web            React SPA (reader, editor, library views)
apps/api            Fastify server, routes per bounded context
packages/core       domain logic shared by web + api:
                      anchors (DOM ⇄ passage offsets, code points ⇄ UTF-16),
                      reference parsing ("Jn 3:5", "Aug. Tract. 12.5"),
                      citation formatting, ProseMirror schema
packages/db         migration runner, Kysely client, generated table types
workers/ingest      Python ingestion / OCR worker
importers/          one-off structured-text importers (OSIS/USFM, ThML, TEI)
db/migrations       numbered SQL migrations (the schema's source of truth)
db/validation       model validation scenarios, run against the migrations
deploy/             Docker Compose, Caddy, Dockerfiles
scripts/            backup / restore
docs/
```

### 2.4 Privacy, security, data ownership

* Every user-data row carries `user_id`. The API sets `app.user_id` per
  transaction, and **Postgres row-level security** enforces ownership as
  defence in depth (scenario S12).
* **Users and workspaces.** You are the only user for now, with the `owner`
  role. Later you can invite others. There is no public sign-up: an
  invitation is a single-use emailed link (only its hash is stored) that
  expires. Each invited `member` gets a completely private workspace. Their
  notes, writing, highlights, uploads and AI history are invisible to everyone
  else, you included, through the app. The one thing users share is the
  **read-only base library** of rights-cleared texts, so the KJV is stored
  once rather than once per person. You can see the user list, set each
  user's AI limit and upload quota, and disable an account. Members can't see
  other users or raise their own limits (S17).
* Library content is shared or private per work and edition (`owner_user_id`
  null = shared). Uploads are always private to the uploader. The database
  refuses to make anything shared unless its rights are cleared (S16).
* AI calls send only the retrieved passages and the question, never the whole
  library. The provider and model are recorded on every message.
* **Export** (Phase 1, not an afterthought): a single archive containing
  documents as Markdown + Pandoc footnotes and as ProseMirror JSON; notes;
  highlights and bookmarks as W3C Web Annotation JSON-LD; citations and
  bibliography as CSL-JSON; and a manifest of editions with content hashes.
  *Built in 1.6 (v1):* the Export button makes a .zip on the device
  (`apps/web/src/export/`): writing as Markdown with front matter (a series is
  a numbered folder), highlights and bookmarks, `SOURCES.md` (sources and
  licences, with credit lines), `sources.csl.json`, and `library.jsonld`
  (schema.org documents and series; marks as Web Annotations with
  TextQuoteSelectors). Library texts are never included, only marked passages.
  Each document can also be downloaded alone as `.md`. Pandoc footnotes,
  ProseMirror JSON and the content-hash manifest come with citations (Phase 2).
  *Added in 2.4:* links between documents become relative Markdown links
  (to the heading, where there is one); `prosemirror/<id>.json` keeps each
  document exactly as the editor holds it; and `manifest.json` lists every
  document's files, each edition used with its content hash (sha256 over the
  sha256 of each passage's text, in reading order, from
  `GET /api/library/manifest`; left empty when exporting offline), and each
  cited passage's hash, so a quotation can be checked against its source
  years later.
* **Backups:** nightly `pg_dump` + file sync to cheap off-site object
  storage (Backblaze B2 or Cloudflare R2; cents per month at this size),
  30 daily + 12 monthly copies kept, and a documented, tested restore drill.
  Every device also holds a full copy of your notes and writing, so the server
  is never the only copy of your own work.
* **Reliability for little money:** a free uptime monitor pings the server.
  Because the app is offline-first, an outage delays sync but never blocks
  reading downloaded sources or writing.

### 2.5 Offline design

**Writing works offline, always.** Everything you author lives first in the
device's local SQLite database and syncs when a connection is available:
notes, documents, projects, citations, highlights, bookmarks, tags and
reading positions. There is no "offline mode" switch. The app always reads and
writes locally, and the network is only used to sync.

**Reading works offline for any source you download.** Each edition has a
*Download for offline* action (also per collection, e.g. "all of NPNF¹").
The server builds a versioned package for the edition
(`library.edition_package`: sections, passages, markup and page labels, with
page images optional because they are large). Rough sizes: a Bible
translation ≈ 1.5 MB compressed, a Fathers volume ≈ 1–3 MB, a scanned book
with page images tens of MB. The library view shows what is on the device,
how much space it uses, and a remove action. The app asks the browser for
persistent storage so downloads are not evicted.

**Sync protocol (single user, several devices).**

1. Every id is a UUID generated on the device, so records created offline
   never collide and a retried upload is harmless.
2. **Pull:** the server keeps a per-user change log (`core.change_log`,
   written by triggers). A device asks for "changes since revision N" and
   receives the changed rows, plus tombstones for deletions (S14).
3. **Push:** offline changes wait in an outbox and are sent through the same
   API as online changes, so every server-side rule still applies.
4. **Conflicts.** Simple records (highlights, bookmarks, positions) use
   last-writer-wins per record, which is safe for one person on a few
   devices. **Document bodies are Yjs CRDTs**: a sermon edited on the laptop
   on a plane and on the phone in the evening merges paragraph by paragraph
   instead of one version overwriting the other. The server stores the Yjs
   state (`document.ydoc`) and derives the ProseMirror JSON and plain text
   used for search, citation indexes and export. A revision snapshot is kept
   before every merge from a device that was offline for a long time.
5. **Highlights made offline on an outdated download.** If the server's copy
   of a passage was corrected while you were offline, your highlight is
   accepted, stored against the version you saw, and marked *needs review*.
   The normal re-anchoring job then moves it onto the same words in the
   corrected text, or asks you to confirm (S15). Work is never lost and
   never silently attached to different words.

**Study helps offline.** The cross-references and the Hebrew and Greek
lexicons download together as one *study pack* (`GET /api/library/study-pack`,
versioned by the datasets' hashes). With it, the Passage Guide (the passage in
each downloaded Bible, and related passages) and word study (the lexicon
entry, and uses found in downloaded Bibles' Strong's markup) work offline;
the server's answer is used whenever it can be reached.

**What needs a connection:** semantic search, the AI assistant, what other
books in the library say about a passage (the guide's citations), importing
new sources, and OCR. Full-text search works offline over downloaded sources
and your own notes (SQLite FTS5).

**Platform caveat:** on iPhone and iPad, Safari may clear the storage of
*websites* that haven't been opened for several weeks, but not of apps added
to the Home Screen. Since the iPad is a primary device, installing the app to
the Home Screen is part of setup. The app also prompts for it on first use
and warns about unsynced changes. If browser storage ever proves unreliable, the same
code can be wrapped as a desktop or mobile app (Tauri or Capacitor) without
changing the data model.

### 2.6 Devices: laptop and iPad, and preaching mode

**Devices.** The laptop is the main research and writing machine (split
screen, keyboard). The iPad is first-class too:
* In landscape it uses the same split screen (an iPad's landscape width fits
  both panes); in portrait it uses the two-tab Reader ⇄ Editor layout.
* Touch-sized controls, text selection with handles that snap to words for
  highlighting, and support for an external keyboard.
* Installed to the Home Screen, so it opens full screen without Safari's
  address bar, keeps its offline data, and starts like an app.

**Preaching mode** (for any document; designed for sermons on the iPad). One
tap on **Present** in the editor:
* **Full screen, nothing else on screen:** no toolbars, sidebars, footnote
  markers or editing cursor. Read-only, so a stray touch can't change the
  sermon.
* **Large, adjustable text** (size, line spacing, margins) remembered per
  device. Light, dark and warm themes; dark suits a dim sanctuary.
* **Easy page turning:** tap the lower part of the screen to advance one
  screenful, the upper part to go back, or scroll normally. A Bluetooth page
  turner or foot pedal works too, since they send arrow or page keys.
* **Screen stays awake** while presenting, using the browser's Screen Wake
  Lock. This must be tested early on your iPad in Home Screen mode. If iPadOS
  doesn't honour it there, the fallback is a one-time prompt to set
  Auto-Lock to "Never" during services.
* **Works with no Wi-Fi:** the sermon is already on the iPad (§2.5), so
  church internet doesn't matter.
* Tap the top edge for a minimal overlay: exit, text size, a jump-to-heading
  outline, and an optional small clock or elapsed timer (off by default).
* Reopening a sermon in preaching mode returns to where you left off.

---

## 3. Data model

### 3.1 Layers

```
library   Work ─< Edition ─< Section (tree) ─< Passage >─ Page
              │        └─< SourceFile, IngestionRun     └─< PassageRevision
              └─< WorkAuthor >─ Person        Edition ─< EditionContributor >─ Person

study     Anchor (edition, start passage+offset, end passage+offset, exact/prefix/suffix)
            ├── Highlight (1:1)      ├── Bookmark (n:1)     └── ReadingPosition (per edition)
          Tag ─< Tagging (exclusive arc → edition | bookmark | highlight | document | project)

writing   Project ─< ProjectItem (outline tree; exclusive arc → document | bookmark | highlight | edition)
          Document (notes AND long-form) ─< DocumentRevision
          Citation ──> Anchor;  DocumentCitation, DocumentLink  (derived from content)

ai        LibraryChunk(passage range) ─< ChunkEmbedding(model)   DocumentChunk(block ids)
          Conversation ─< Message ─< Evidence ──> Anchor | Document block
```

```mermaid
erDiagram
  WORK ||--o{ EDITION : "has"
  EDITION ||--o{ SECTION : "structured as"
  EDITION ||--o{ PASSAGE : "contains"
  EDITION ||--o{ PAGE : "printed on"
  EDITION ||--o{ SOURCE_FILE : "original files"
  SECTION ||--o{ PASSAGE : "groups"
  PASSAGE ||--o{ PASSAGE_REVISION : "text history"
  PASSAGE ||--o{ ANCHOR : "start / end"
  ANCHOR ||--o| HIGHLIGHT : ""
  ANCHOR ||--o{ BOOKMARK : ""
  ANCHOR ||--o{ CITATION : ""
  ANCHOR ||--o{ AI_EVIDENCE : ""
  CITATION ||--o{ DOCUMENT_CITATION : "used in"
  DOCUMENT ||--o{ DOCUMENT_CITATION : ""
  DOCUMENT ||--o{ DOCUMENT_REVISION : ""
  PROJECT ||--o{ PROJECT_ITEM : "outline"
  PROJECT_ITEM }o--o| DOCUMENT : ""
  PROJECT_ITEM }o--o| BOOKMARK : ""
  PASSAGE ||--o{ LIBRARY_CHUNK : "start / end"
```

### 3.2 How the brief's conceptual entities map to tables

| Brief entity | Where it lives | Notes |
|---|---|---|
| User | `core.app_user` | |
| LibraryCollection | `library.collection`, `collection_edition` | |
| Source | `library.work` | The abstract work (Augustine, *Tractates on John*). |
| SourceEdition | `library.edition` | A concrete text (NPNF¹ vol. 7, trans. Gibb, 1888). **Annotations attach here.** Holds bibliographic, licence and acquisition metadata. |
| SourceFile | `library.source_file` | Content-addressed originals, page images, OCR output. |
| SourceSection | `library.section` | Logical tree (book/chapter/tractate/heading). Optional. |
| SourcePassage | `library.passage` | Atomic addressable text unit. |
| SourceLocation | `study.anchor` | The single location primitive. |
| — (physical) | `library.page` | Physical pages, kept separate from logical structure. |
| ReadingProgress | `study.reading_position` | One row per user × edition. |
| Bookmark, Highlight | `study.bookmark`, `study.highlight` | Separate objects. A passage can have both. |
| Annotation | `highlight.comment` (short marginal note) **or** a `note` document that cites the anchor | Avoids a third overlapping "annotation" concept. |
| Note | `writing.document` with `kind = 'note'` (+ `note_kind`: observation, question, argument, …) | Same editor, citations and links as long-form writing. A note can be promoted to a draft by changing `kind`. |
| Tag | `study.tag`, `study.tagging` | |
| WritingProject | `writing.project` | Sermon series, book, article series, study. |
| WritingDocument | `writing.document` | |
| DocumentSection | `writing.project_item` (outline tree) **+** headings inside a document | A book is a project whose outline items are chapter documents. Within a document, sections are headings with stable block ids. |
| Citation | `writing.citation` | Persistent object. The document only holds `{citationId}`. |
| CitationTarget | `citation.anchor_id → study.anchor` | One target per citation. Multi-target footnotes ("cf. A; B") are several citation nodes in one footnote. |
| DocumentRevision | `writing.document_revision` | Snapshots (periodic, manual, before restore, before accepting AI text). |
| SearchIndexRecord | Generated `tsvector` columns + `ai.*_chunk` tables | No separate table: indexes live beside the data and cannot drift from it. |

### 3.3 Key modelling decisions

1. **Work vs Edition.** "John 3:5" is a property of the work; "*born of water
   and of the Spirit*" is a property of the KJV edition. Citations, highlights
   and quotations always bind to an **edition**, so a different translation is
   never silently substituted. Cross-edition questions ("everything I've
   marked on John 3:5") go through **canonical references** (§6.1), not by
   moving annotations.
2. **Two independent hierarchies.** The *logical* hierarchy is sections and
   passages. The *physical* hierarchy is pages and line boxes. A paragraph can
   cross a page break (`passage.page_breaks`). A page holds many passages. A
   PDF with no detectable structure has passages but no sections, and still
   works.
3. **Notes and long-form documents share one table.** The brief's notes need
   everything documents need: rich text, citations, links, search, reuse
   across projects. One table avoids two editors and two citation paths.
4. **Projects reference, never copy.** `project_item` is an outline tree whose
   leaves point to documents, bookmarks, highlights or editions. The same note
   sits in many projects (S6).
5. **Derived indexes are rebuilt from content.** The ProseMirror JSON is the
   truth for what a document contains. `document_citation` and
   `document_link` are rebuilt on save, so "where is this passage cited?" and
   backlinks are always consistent with the text (S5). With offline sync, the
   Yjs state (`document.ydoc`) is the truth and the ProseMirror JSON is
   derived from it on the server after each sync.
6. **Exclusive-arc foreign keys** (`num_nonnulls(...) = 1`) instead of
   polymorphic `(type, id)` strings, so every reference keeps database-level
   integrity.
7. **Composite foreign keys `(edition_id, passage_id)`** make it impossible
   for an anchor, reading position or chunk to pair an edition with another
   edition's passage (S2).

---

## 4. Source ingestion and document storage

### 4.1 Storage

* **Originals are immutable and content-addressed** (`sha256/ab/cd/<hash>`).
  Re-importing the same file is a no-op. A corrected scan is a new file.
* Derived artefacts (page images, OCR hOCR/ALTO with word boxes and
  confidences, extracted text) are stored as `source_file` rows with a role.
  They can be regenerated but are kept, because annotations may depend on
  them.
* Passage text is stored **NFC-normalised** in Postgres. The original
  formatting (italics, red letters, translator's notes, poetry indentation)
  is stored as offset spans in `passage.markup`, so plain text stays the
  single thing offsets count over.

### 4.2 Pipeline (every source type)

Each stage is a job. Stage results and quality metrics go to
`library.ingestion_run`.

1. **Register:** create Work and Edition, with mandatory licence status
   (`public_domain | open_license | licensed | personal_copy | unknown`).
   Upload the original.
2. **Extract:** format-specific (table below).
3. **Structure:** build the section tree from markup, TOC, bookmarks or
   headings. Fall back to pages only.
4. **Passage-ise:** split into passages (verse, paragraph or block). Assign
   `seq`, a **stable `passage_key`**, page spans and line geometry.
5. **Canonicalise:** assign `canon_ref` / `canon_range` (Bible ordinals,
   work references).
6. **Index:** the `tsvector` is generated automatically. Then enqueue chunking
   and embedding.
7. **Quality:** record OCR confidence per page and passage, count suspicious
   tokens, and flag the edition `needs_review` above thresholds.
8. **Reconcile** (re-ingest only): §4.4.

| Format | Extraction | Passage unit | Location data |
|---|---|---|---|
| Structured Bible (OSIS, USFM/USX, Zefania) | Importer per format | verse (+ paragraph/poetry markers in markup) | `John.3.16`, versification scheme |
| Structured patristic texts (CCEL ThML, TEI, First1KGreek TEI) | XML importer | paragraph / numbered section | work ref (`Aug.Tract.Io.12.5`), printed page milestones → `page_breaks` |
| HTML / plain text | Readability-style cleanup → headings/paragraphs | paragraph | heading path + paragraph |
| EPUB | Spine order → XHTML → same as HTML | paragraph | chapter / heading + paragraph (no CFI dependency) |
| PDF with text layer | PyMuPDF blocks, lines and spans with bboxes; header/footer and hyphenation repair | text block / paragraph | page index + printed label + line boxes |
| Scanned PDF / images | OCRmyPDF (Tesseract 5) → hOCR with word confidences. Optional Kraken for polytonic Greek. Optional cloud OCR only with explicit consent. | text block | as above + `ocr_confidence`, `text_status = ocr_unreviewed` |

### 4.3 OCR is never trusted

* The original page image is always one click away. The **verification view**
  shows the passage text beside the cropped page region (from
  `passage.geometry`).
* The user can correct text. A correction writes `passage_revision` (the OCR
  text is kept), bumps `text_version`, and sets `text_status =
  user_corrected` (S4).
* Low-confidence passages are visibly marked in the reader. A citation to OCR
  text defaults to `needs_verification`.

### 4.4 Re-ingestion without orphaning annotations

When an edition is re-ingested (a better scan, a fixed importer):

* Passages are matched by `passage_key`, then by text hash, then by fuzzy
  alignment. Matched passages **keep their UUID**. Changed text goes through
  `passage_revision`.
* Anchors on changed passages appear in `study.anchor_drift`. The
  re-anchoring job looks for `exact` (with `prefix`/`suffix`
  disambiguation) in the new text:
  * one unambiguous match → offsets updated, `status = reanchored` (the quoted
    words are identical, so the citation stays honest);
  * otherwise → `status = needs_review`. The anchor is never silently moved
    onto different words.
* A **different edition is never a re-ingest.** A new translation or printing
  is a new `edition` row.

### 4.5 Corpus and rights: public domain + correctly attributed open licences

Decision: **no paid licences, no legal grey areas.** Texts are either in the
public domain (judged under US law; publication before 1931 is the safe rule
of thumb) or under an open licence whose conditions the app fulfils
automatically.

**Rules the database enforces** (S16), so they can't be forgotten:

| Rule | Mechanism |
|---|---|
| Every text states why we may use it before it can be opened | `edition.rights_basis` required for `status = ready` |
| Nothing enters the shared library (visible to all users) unless it is public domain or openly licensed **and** its rights were reviewed | check constraint `shared_requires_cleared_rights`. Personal copies can never be shared. |
| Open-licence texts carry their exact credit line, licence name and licence link | check constraint `open_license_attributed` |
| Texts whose licence or trademark forbids alteration can't be edited | `edition.text_locked`. Corrections are refused; only a re-import from the official source changes the text. |
| The source's terms are kept as they were on the day we downloaded | `edition.terms_file_id` → a stored snapshot of the terms page |

**How attribution is handled** (CC BY / CC BY-SA require credit to the
creator, a copyright notice, the licence name and link, and a note of any
changes, without implying endorsement):

* The reader shows the credit line in the edition's info panel and in a
  footer on every page of that text.
* A citation of an open-licence text prints the short credit in the footnote.
  Every export (Markdown, Word/PDF later) appends a **"Sources and licences"**
  section with the full credit line, licence and link for every open-licence
  text quoted.
* If you alter a quotation (an ellipsis, a bracketed word, your own
  revision), the citation is already flagged as modified (§6.5), and the
  credit then reads "adapted" as the licence requires.
* **CC BY-SA ("share-alike")**: quoting verbatim with credit is fine. If you
  *adapt* BY-SA text (for example, your own revised translation built from
  it), the adaptation must carry the same licence. The app warns when a
  modified quotation comes from a BY-SA source.
* The app never presents a licensor as endorsing your work.

*This is a careful engineering reading of the licences, not legal advice.
Before inviting other users, have a lawyer review this section together with
§4.6.*

**Specific sources** (verified December 2026):

| Group | Texts | Rights notes |
|---|---|---|
| English Bibles | KJV, ASV (1901), WEB, Berean Standard Bible, Douay-Rheims (Challoner), Young's Literal, Brenton's English Septuagint (1851) | Public domain. KJV is under Crown letters patent in the UK only. **"World English Bible" is a trademark usable only for unaltered copies**, so WEB is `text_locked`. Import from eBible.org's official files. |
| Greek NT | Robinson-Pierpont Byzantine (2005), Westcott-Hort (1881), Tischendorf 8th: public domain. **SBLGNT: CC BY 4.0** | SBLGNT credit line: "SBL Greek New Testament. Copyright © 2010 Society of Biblical Literature and Logos Bible Software." Confirm against sblgnt.com's licence page at import. |
| Hebrew OT / Greek OT | Westminster Leningrad Codex; Swete's Septuagint | Public domain. *Rahlfs-Hanhart is copyrighted: excluded.* |
| Greek Fathers (original) | **First1KGreek: CC BY-SA 4.0** (per its repository metadata; confirm the LICENSE file at import) | Share-alike: verbatim quotation with credit is fine; adaptations must be BY-SA. |
| Church Fathers (English) | ANF (10 vols), NPNF¹ (14), NPNF² (14) (1885–1900 translations); Lake's *Apostolic Fathers* (1912–13) | The translations are public domain. **Where the digital text comes from matters** (see below). |
| Fathers (Latin/Greek) | Migne PG/PL scans | Public domain scans. Need OCR (Phase 3). |

**The Church Fathers source.** The convenient digital ANF/NPNF texts come
from CCEL. CCEL states that its books are based on US public-domain editions
(with copyright claimed on its formatting) and that they "may be used for
personal, educational, or non-profit purposes". Republishing or commercial use
requires contacting CCEL.

**Decision:** this library is non-profit, so CCEL's texts are used under those
terms without a separate request.
* They are imported as editions owned by you (`license_status = licensed`,
  `rights_basis` = "CCEL terms: personal, educational or non-profit use",
  terms page snapshot stored), with CCEL credited as the source in each
  edition's information panel.
* **One point to revisit when you first invite someone:** CCEL's page treats
  "republishing" separately from use. Making these files available to other
  people's accounts could be read as republishing. The database therefore
  keeps them private to you (the sharing rule in S16) until you decide.
  Options at that point: confirm with CCEL, or give invited users
  public-domain copies OCR'd from the original 1880s scans (Phase 3).
  Nothing has to be decided before then.

Other sources follow the same check at import: Wikisource transcriptions of
public-domain texts are fine; Project Gutenberg texts are public domain in the
US but carry a "Project Gutenberg" trademark licence in their header, which
must be kept intact or stripped together with the name.

**Suggested first import (Phase 1):** KJV, WEB, BSB, Robinson-Pierpont,
SBLGNT, Westminster Leningrad Codex, Brenton LXX, plus (as your private
CCEL editions) Augustine's *Tractates on John* (NPNF¹ 7), Chrysostom's
*Homilies on John* (NPNF¹ 14) and Cyril of Jerusalem's *Catechetical Lectures*
(NPNF² 7).

### 4.6 Personal uploads

Every user can add documents to their own library: PDF (text or scanned),
EPUB, HTML, plain text. Uploads go through the same pipeline as everything
else (§4.2), so they get the same reader, highlights, citations and search.

* **Always private** to the uploader. An upload can only reach the shared
  library through your explicit rights review, and only if it is public
  domain or openly licensed (enforced, S16).
* **Rights are declared at upload**: public domain (with basis), open licence
  (credit line + licence link required), or "my own copy for private study".
  A text can't be opened until this is stated.
* Excerpts of an uploaded book are sent to the AI provider only when its
  owner asks a question that retrieves them. Each upload has an "exclude from
  AI" switch.
* **Storage quota** per user (default 2 GB, set by you) so one account can't
  fill the server.
* DRM-protected e-books can't be imported, and the app won't try to remove
  DRM.
* When other users exist, the terms they accept at invitation state that they
  upload only what they have the right to keep a private copy of. There is a
  way to remove content on request. (Part of the lawyer review above.)

Phasing: born-digital uploads (text, HTML, EPUB, PDF with a text layer) in
Phase 2. Scanned PDFs (OCR) in Phase 3.

---

## 5. Search

### 5.1 Full-text (Phase 1)

* A generated `tsvector` on `library.passage` (per-edition text-search config:
  `english` for English, `library.simple_unaccent` for Greek, Latin and Hebrew
  so `λογος` finds `λόγος` — S8), on `writing.document` (title weighted
  above body), and an expression index over highlight text + comment.
* `pg_trgm` for fuzzy matching of titles, names and misspellings
  ("Nicodemvs" → Nicodemus, S8).
* Search is scoped by facets: collection, work kind, author, edition, date
  range, canonical range ("only John 3"), and the user's tags.
* **Scale check:** a Bible translation is about 31k verses. All 38 ANF/NPNF
  volumes are a few hundred thousand paragraphs. Postgres GIN handles that
  comfortably on modest hardware. If ranking quality becomes the limit,
  `pg_search` (BM25 inside Postgres) or an external Meilisearch/Typesense
  index can be added behind the same search API without changing the data
  model.

### 5.2 Semantic search (Phase 4; schema ready now)

* **Chunks follow passage boundaries.** An `ai.library_chunk` is a run of
  consecutive passages (≈200–400 tokens, never splitting a passage unless one
  passage alone is too long). It stores `start_passage_id` and
  `end_passage_id`. So **every semantic hit maps back to exact passages, and
  from there to an anchor and a citation** (S11).
* **Embeddings are per model.** `ai.embedding_model` registers provider,
  model and dimensions. Vectors are stored per (chunk, model), with one
  partial HNSW index per model (`(embedding::vector(N)) … where model_id =
  k`). Switching providers means re-embedding in the background while the old
  index keeps serving.
* **Embeddings at no cost:** a small open multilingual embedding model (e.g.
  multilingual-e5-small, or a quantised BGE-M3), run by the ingestion worker.
  Embedding the whole initial corpus is a one-off batch job. If it's too slow
  on the VPS, run it once on your own computer and upload the vectors. Query
  embeddings (one short string per search) run on the VPS CPU. A hosted
  embedding API remains an option (a one-off cost of a few dollars for the
  whole library). Choose by measured retrieval quality on a small labelled set
  of questions.
* **Hybrid retrieval:** run full-text and vector queries in parallel, fuse
  with reciprocal-rank fusion, optionally re-rank, then diversify by edition
  and author so one prolific source doesn't drown the rest. The user's own
  notes (`ai.document_chunk`) are a separate, clearly labelled result set.

---

## 6. Passages, anchors, bookmarks, highlights and citations

### 6.1 Three levels of identity

| Level | Identity | Stable across | Example |
|---|---|---|---|
| **Canonical reference** | `canon_ref` text + `canon_range` int range | editions and translations of the same work | `John.3.5` → `[43003005, 43003006)` · `Aug.Tract.Io.12.5` |
| **Passage** | UUID (+ `passage_key` unique per edition) | re-ingestion of the same edition | KJV `John.3.5` · NPNF `tr12.p5` · scan `pg0011.b01` |
| **Anchor** | UUID → (edition, start passage, start offset, end passage, end offset) + `exact`/`prefix`/`suffix` | text corrections (via re-anchoring) | "born of water and of the Spirit" |

* **Bible ordinals** encode `BBCCCVVV` as one integer
  (`library.bible_ord`), so a verse range is an `int4range`, and "anything
  touching John 3:5" is an indexed `&&` (overlap) query across all editions
  (S2). Editions record their **versification** (KJV, LXX, Vulgate, MT). A
  mapping table for Psalms and Malachi numbering differences is a Phase 1
  task.
* **Non-biblical works** use a work-specific reference scheme
  (`work.ref_scheme`, e.g. CTS-style `Aug.Tract.Io.12.5`). This lets the
  English NPNF paragraph and the Latin PL column of the same section be
  aligned without pretending they are the same text.
* **Pages are a locator, not an identity.** Printed page labels are stored
  only when extracted (`page.page_label`, never guessed). Physical PDF page
  indexes are stored separately. Citation text uses printed labels when
  known, otherwise "PDF p. N" explicitly.

### 6.2 Offsets

* Offsets are **Unicode code points into NFC passage text**. Postgres counts
  code points natively. The browser works in UTF-16 units, so `@app/core`
  converts at the boundary. Without this, every astral character and every
  decomposed Greek accent would shift highlights. The database rejects
  non-NFC text (S9).
* A multi-passage range joins passages with a single `\n` when resolving
  `exact` (`study.resolve_text`). The client builds `exact` from the passage
  model with the same rule, never from DOM `toString()`.
* The database refuses an anchor whose `exact` does not equal the source text
  at the given offsets (S1). An annotation cannot be created on words that are
  not there.

### 6.3 Anchor lifecycle

1. **Create.** The selection in the reader is mapped to DOM range → (passage
   element `data-passage-id`, UTF-16 offset) → code-point offset. The client
   sends `{edition, start, end, exact, prefix(32), suffix(32)}`. A database
   trigger validates it and stamps passage `text_version`s and the derived
   `canon_range`.
2. **Render.** The reader fetches anchors for the passages in view (indexed by
   start and end passage) and paints them as `Highlight` ranges.
3. **Drift.** If a covered passage's `text_version` changes, the anchor
   appears in `study.anchor_drift`.
4. **Re-anchor or review** (§4.4). Status is visible in the UI. A
   `needs_review` highlight shows the original `exact` beside the current
   text.

Collapsed anchors (start = end) represent pure locations, such as "resume
here" bookmarks.

### 6.4 Reading progress, bookmarks, highlights

* **Reading position:** one row per (user, edition): passage + offset, upserted
  (debounced) as the reader scrolls. "Continue reading" lists editions by
  `updated_at` (S13). Manual "resume here" points are `bookmark.kind =
  'resume'`.
* **Bookmark:** anchor + title + note + tags. It can be attached to any number
  of projects via `project_item` without belonging to them (S6).
* **Highlight:** anchor (1:1) + user-defined style (`highlight_style`:
  colour + *meaning*, e.g. "Christology") + optional short comment. Longer
  thoughts are notes that cite the same anchor. The reader's side panel shows
  both together.
* All three are searchable (highlight text + comment, bookmark title + note),
  filterable by edition, author, tag and date, and navigable (anchor →
  edition + passage → scroll + flash).

### 6.5 Citations

**Insert (reader → editor).**

1. Select text, then choose *Insert quotation*, *Insert citation* or *Cite as
   paraphrase*.
2. The API creates an anchor + `writing.citation{kind, quoted_text snapshot}`
   in one transaction.
3. The editor inserts a block quote or inline quotation (for quotations) and a
   `citation` inline node `{citationId}` that renders as a footnote marker.
   Footnote numbering is computed at render time and never stored.

**Navigate (editor → reader).** Clicking the footnote resolves citation →
anchor → edition + passage. The **left pane** opens there, scrolls the range
into view with surrounding context, and flashes it. The editor's cursor and
scroll are untouched (pane state is independent; §6.8).

**Format.** The footnote text is *generated* from edition metadata + anchor,
never typed. Examples:
- `John 3:5 (KJV).`
- `Augustine, Tractates on the Gospel of John 12.5 (NPNF¹ 7:84–85), trans. John Gibb.`
  The page range is derived from `page_breaks` (S3).

Version 1 has one consistent house format. Later, CSL styles (citeproc-js)
use `edition.csl`, which is stored from day one.

**Sources outside the library (built in 2.1).** Not everything a writer
quotes is in the library: a book on their own shelf, a journal article, a web
page, a sermon they heard. They describe it once (`writing.source`: kind,
title, author, editor, translator, container, publisher, place, date,
volume, issue, pages, URL and access date, DOI, ISBN, a private note) and can
cite it again. Such a citation has `source_id` instead of `anchor_id`
(exactly one of the two, a database check) and a typed `locator` ("p. 34").
Its footnote is generated in the same house format, so every borrowed word in
the writing says where it came from, in or out of the library. A quotation
from outside the library keeps the words as the writer entered them; the app
cannot check them against a text it does not hold, and the export's
`SOURCES.md` says so.

*Built in 2.1:* migration 0010 (`writing.source`; `citation.source_id`,
`locator`, `updated_at`, `deleted_at`), both synced like the reading layer.
In the reader, a selection offers **Quote**, **Cite** and **Paraphrase** into
the open document; the server stores a library quotation's words from the
anchor itself, never from what the device sent. In the editor, **Cite
source…** cites a source outside the library. Footnote numbers are a CSS
counter and the notes list under the editor; a note opens its passage in the
reader (scrolled to and flashed) or can be corrected. Export writes Pandoc
footnotes and adds the outside sources to `SOURCES.md` and
`sources.csl.json`.

*Built in 2.2 (checking citations):* each note under the editor shows its
state (not checked yet, checked on a date, check again) and **Mark checked**.
The device only asks; the server records the check (migration 0011): the
hash of the cited text as it is now, or of a source citation's words and
place. A passage whose words have changed cannot be marked checked; it must
be cited again. When a library passage's text changes, a trigger sets every
citation over it back to `needs_verification`, and the change log carries
that to every device. Editing a checked source citation's words or place
asks for a new check; changing only its lead-in or comment keeps it.
The quoted words in the writing are compared with the cited text on the
device (`compareQuotation` in `@rlw/core`): the same words pass; an
ellipsis or [bracketed] change whose remaining pieces are the source's, in
order, is allowed but flagged; anything else is flagged as differing and
cannot be marked checked. **Check citations** in the writing list shows
every citation across your documents, those needing attention first.

**Integrity rules.**

| Rule | Mechanism |
|---|---|
| Quotation vs paraphrase vs reference | `citation.kind`. Quotations require `quoted_text`. |
| Never substitute another edition | Citation → anchor → one edition (composite FKs). Cross-translation comparison is a reader feature, never a citation rewrite. |
| Verification status | `unverified` / `needs_verification` / `verified`. `verified` stores the hash of the anchored text at that moment. |
| Detect stale verification | If the anchored text's hash ≠ `verified_against_hash`, the status reverts to `needs_verification` (S7). |
| Detect edited quotations | On save, the quotation text in the document is compared with `quoted_text` and the source. Ellipses and bracketed insertions are allowed but flagged for review. |
| OCR sources | Citation defaults to `needs_verification`. The verify action opens the page-image comparison. |
| Never fabricate locators | Page labels come only from `page.page_label`, references only from `canon_ref`/sections. Missing data is shown as missing. |
| Survives reorganisation | The document stores only `citationId`. Moving paragraphs, documents or projects never touches the citation (S5). |

### 6.6 AI provider and cost

Because the assistant only reads passages retrieved from *your* library, it
doesn't need a model's general knowledge. A cheap or free model is a
reasonable fit, and the server-side quotation check (step 3 below) catches
weaker models when they misquote.

**Groq free tier as the default.** Groq hosts open models (currently mainly
gpt-oss and Qwen on the free plan) behind an OpenAI-compatible API, so the
adapter is small. The limits are the catch. Recent reports give about 30
requests a minute, 1,000 a day, **8,000 tokens a minute** and 200,000 tokens a
day, and the free catalogue changes often. One report even announces a cut to
100 requests a day from 14 December 2026, which I could not confirm.
In practice:

* one question can carry ≈ 6,000 tokens of retrieved passages (about 15–20
  paragraphs or verses), which is enough for "what does Augustine say about
  John 3:5";
* roughly 25–30 questions a day;
* not enough for "compare five Fathers on the new birth", which wants
  15–30k tokens of passages.

**Fallback for big questions: a cheap paid model, chosen per request.** The
retrieval step knows how much evidence a question needs. When it won't fit the
free tier, the request goes to a paid adapter (asking you first, or
automatically under a monthly cap you set). Cost per question, assuming
≈ 12k tokens of passages in and ≈ 1k tokens out:

| Model | Cost per question | 100 questions/month |
|---|---|---|
| Groq free tier | $0 (within the limits above) | $0 |
| Claude Haiku 5.5 | ≈ $0.002 | ≈ $0.20 |
| Claude Sonnet 5.5 | ≈ $0.03 | ≈ $3 |
| Claude Opus 5.5 | ≈ $0.07 | ≈ $7 |

**Decision: Groq first until its limits are hit, then Claude Haiku 5.5
within a monthly limit, metered per user.** Routing per question
(`ai.route`, S17):

1. Estimate the question's size (retrieved passages + expected answer).
2. Use **Groq's free tier** if it is not currently rate-limited and the
   question fits its per-minute token cap. Groq's API reports remaining quota
   in its rate-limit headers and answers HTTP 429 when exhausted. Either sets
   `ai.provider.blocked_until`, and the next question skips Groq until then.
3. Otherwise use **Claude Haiku 5.5**, but only if this month's spend plus
   this question's estimated cost stays within the user's limit
   (`ai.budget.monthly_limit_usd`).
4. Otherwise reply "monthly AI limit reached", with the date it resets. Free
   tier questions keep working when Groq's minute or day resets.

**Metering.** Every call is written to `ai.usage` (user, provider, model,
tokens, cost). Each user sees their own month: questions asked, free vs paid,
spend against limit. You set each user's limit (suggested default: $2/month,
which at ≈ $0.002 per Haiku question is about 1,000 large questions). Members
can read their limit but not change it (S17). A "think harder" option with a
larger model can be added later as another provider row with its own price;
it counts against the same limit.

**Things to know:**
* **Groq's free quota belongs to the deployment, not to each user.** With
  several users, one heavy user can use up the free minute or day for
  everyone, after which everyone falls through to Haiku within their own
  limits. A per-user daily share of the free tier is a small addition if that
  becomes a problem.
* Check Groq's terms before inviting other users: free tiers are sometimes
  limited to development or personal use. If so, the fix is configuration
  (Groq's paid tier or Haiku only), not code.
* Check Groq's console for your account's live limits and its data-use terms
  before relying on it.

### 6.7 AI grounding protocol (Phase 4)

1. **Retrieve** with hybrid search (§5.2). Each candidate is a passage range
   with a short-lived handle `[P17]` and its bibliographic label.
2. **Generate.** Send the passages as separate content blocks and require
   every claim to reference the handles. Open models (Groq) use a
   structured-output schema (`{text, evidence:[{handle, quote?}]}`). With
   Claude, the Messages API's built-in **citations** feature returns
   `cited_text` with block-level locations, which map one-to-one to our
   passages.
3. **Verify server-side, for every provider.** Each handle must be one that
   was actually retrieved. Each quotation must occur **verbatim** in the
   resolved anchor text. Failures are marked `quote_verified = false` and
   shown as *unsupported*, never quietly dropped (S10 catches a fabricated
   quote).
4. **Store** `ai.message` (provider, model, retrieval trace) + `ai.evidence`
   rows → anchors, so every significant claim can be inspected.
5. **Present** AI output in its own panel with distinct styling for source
   quotation, paraphrase, synthesis and the user's own notes. Nothing enters a
   document unless the user chooses *Insert*. Inserted text carries a
   `provenance: ai` mark (with `messageId`) until the user edits or clears it.
   A revision snapshot is taken before insertion.
6. **Missing evidence.** If retrieval returns nothing relevant, the assistant
   says so. The prompt forbids answering from general knowledge without
   labelling it as such.

### 6.8 Workspace state

`left pane {edition, passage, offset}`, `right pane {document, selection,
scroll}`, split ratio and pane collapse are persisted locally per device and
synced. Opening a source from a citation changes only the left
pane. On mobile the same state drives a two-tab layout (Reader ⇄ Editor) with
a persistent "back to where I was" control.

### 6.9 Validation results

`db/validation/run.sh` loads the schema and runs these scenarios against real
Postgres:

| # | Scenario | Result |
|---|---|---|
| S1 | Highlight crossing a chapter boundary (John 2:25–3:2). Mismatched `exact` and reversed ranges rejected. | ✅ |
| S2 | "Everything on John 3:5" across KJV + WEB via `canon_range`. Cross-edition pairing rejected (trigger + composite FK). | ✅ |
| S3 | Patristic quotation crossing a printed page break → `NPNF1 7:84–85`, derived from data. | ✅ |
| S4 | OCR correction: history kept, versions bumped, unchanged quote re-anchored (offset 47 → 53), changed quote flagged `needs_review`. | ✅ |
| S5 | Citation survives moving the document to another project and moving its paragraph into another document. | ✅ |
| S6 | One note and one bookmark listed in two projects without copies. Exclusive arc enforced. | ✅ |
| S7 | Verified citation detected as stale after a source text change. | ✅ |
| S8 | Full-text across editions, accent-insensitive Greek, highlight + comment search, fuzzy misspelling. | ✅ |
| S9 | Greek code-point offsets. NFD text rejected. | ✅ |
| S10 | AI evidence: genuine quote verified, fabricated quote caught. | ✅ |
| S11 | Vector nearest-neighbour → chunk → exact passages (per-model partial HNSW index). | ✅ |
| S12 | RLS: another user cannot see private highlights or a private scanned import, but can read the shared KJV. | ✅ |
| S13 | Reading position upsert/resume. | ✅ |
| S14 | Offline sync: a device pulls exactly the changes since its last revision (new note, edited bookmark, deleted project item). Other users' changes are invisible. | ✅ |
| S15 | Highlight made offline against an outdated download: accepted, flagged *needs review*, then re-anchored onto the same words in the corrected text. An up-to-date anchor with wrong text is still rejected. | ✅ |
| S16 | Rights rules: personal copies can't be shared; shared texts need reviewed rights; open licences need credit line + link; uploads need a stated basis; the WEB text can't be altered except by re-import from the official source. | ✅ |
| S17 | AI routing: Groq free tier first; too big or rate-limited → Haiku; Haiku only within the user's monthly limit, otherwise "limit reached". Members can read but not raise their limit, and can't see other users or their usage. The owner can. | ✅ |

Two issues the run itself caught and fixed: an anchor naming the wrong
edition was rejected for the wrong reason (an explicit edition check was
added to the trigger), and the citation formatter's work-reference
derivation was wrong. That is the point of running the model rather than
only describing it.

---

## 7. Phased plan

### Phase 1: core library and split-screen reader

**Progress.**

* **1.0** is in place except for two parts: the Python ingestion worker (it
  arrives with the first import, 1.1) and a first deployment to a real VPS
  ([operations guide](operations.md)).
* **1.0b** is in place for notes and documents:
  * an installable app that opens offline (service worker and manifest);
  * SQLite in the device's private file storage (OPFS, through the "SAH pool"
    VFS, so the server needs no cross-origin isolation headers);
  * an outbox with last-writer-wins on metadata;
  * Yjs bodies merged on the server, with a `before_merge` snapshot whenever
    a device edited without the latest text;
  * a "This device" check covering Home Screen install, persistent storage,
    offline readiness and screen wake lock.

  The pull uses transaction-id windows (migration 0003) rather than
  "rev > N", which can miss a late-committing change. A browser test in CI
  runs a laptop and an iPad, merging offline edits on both. Other record
  types (highlights, bookmarks, projects) join the same pull/push path when
  their features land. One known limit: the local database can be open in one
  tab at a time. A second tab says so rather than risk diverging copies.
* **1.1** is in place. `packages/importers` reads USFM (eBible.org zips) and
  ThML (CCEL), and loads ten editions in one transaction each, as the schema
  owner: KJV, WEB, BSB, Brenton, Robinson-Pierpont 2018, SBLGNT, the Hebrew
  Masoretic Text, and NPNF¹ 7, NPNF¹ 14 and NPNF² 7 (owner-private). Each
  edition records its rights basis and credit line. A snapshot of the source's
  terms at download time is kept with the content-addressed original.
  Corrections to the plan, from the sources themselves:
  * eBible's `grcbyz` is the 1904 Patriarchal text, so Robinson-Pierpont comes
    from `grcmt` (the 2018 edition, unaccented).
  * eBible's Hebrew (`hbo`) is described only as "following the Masoretic
    Text", without naming the edition. It is imported under that description,
    not as WLC.
  * Each edition keeps its own versification (KJV, MT, LXX). Brenton follows
    Septuagint numbering, and lettered verse parts such as Gen 31:50a are
    their own passages. Mapping between schemes (so a highlight in Ps 51 KJV
    finds Ps 50 LXX) is deferred to milestone 1.2.

  Re-importing a source whose text has changed is refused until anchor
  reconciliation (§4.4) exists. Re-running an unchanged import does nothing. A
  minimal reader (edition, section and previous/next, with notes, printed
  page numbers and the credit line) fills the left pane. The full reader is
  1.2. The Python worker is not needed yet: structured sources import in
  TypeScript, and OCR arrives in Phase 3.

* **1.2** is in place:
  * **Reference jump.** Type "Jn 3:5", "1 Cor 13" or "ii kings 2.11" in the
    reader. Book names resolve by full name, code, common abbreviation or an
    unambiguous prefix; an ambiguous one ("Ju") is refused rather than guessed.
    A verse inside a bridge (3:17–18) lands on the bridge.
  * **Numbering differences.** Whole-chapter shifts that are certain are
    mapped, and the reader says so: Septuagint Psalms (51 → 50), Malachi 4 →
    3:19–24 and Joel 2:28–3:21 → 3:1–4:21 in the Hebrew and Brenton. Verse
    numbers inside Psalm titles (MT and LXX count the title as verse 1) are not
    adjusted: the jump lands on the chapter.
  * **Search**, in one edition or the whole library, ranked, with highlighted
    snippets and per-edition counts. English uses stemming ("love" finds
    "loved"). Greek and Hebrew ignore accents, breathings, vowel points and
    final-sigma form (migration 0005), so "λογος" finds "λόγος". Snippets from
    accented texts are shown without highlighting for now.
  * **Navigation**: Bibles get book and chapter pickers, other works a
    section list. Editions are grouped (Scripture, Church Fathers).

  Not done, deliberately: virtualised passage lists. A section is one chapter
  or tractate (at most a few hundred passages), which renders quickly on an
  iPad; virtualisation can come with whole-book scrolling if that is wanted.
  The texts keep their source spelling: Robinson-Pierpont as distributed by
  eBible writes final sigma as σ, and it is not "corrected".

* **1.3** is in place. `@rlw/core` maps between the screen and stored text:
  * `@rlw/core/dom` turns a DOM selection into passage points (code points
    into NFC text) and back. Verse numbers, note markers, page marks and
    spacing are marked `data-nontext` and never become part of a quotation; a
    selection starting on a verse number snaps to the verse's first letter.
  * `makeAnchor` records the exact text with 32 code points of context;
    `relocateAnchor` finds it again after a correction, and gives up (needs
    review) on a tie or when the text is gone; `anchorSegments` splits
    multi-passage and overlapping anchors per passage for painting.
  * Tests cover styled spans, astral characters, Greek, selections across
    paragraphs and passages, and ranges made only of non-text parts.
  * The reader uses it for "Copy with reference": select text, get
    `“…” (John 3:16–17, BSB)` or `“…” (NPNF1 7, Tractate I, pp. 7–8)`.

  The library grew by 23 public-domain volumes from CCEL (Matthew Henry's
  Commentary, Wesley's Notes and Sermons, Spurgeon, Bunyan, Edwards, Owen,
  Ryle, Torrey, Murray, Meyer), private to the owner like the NPNF volumes.
  Works that are in copyright or not yet verified are listed under "Sources
  elsewhere" (migration 0006) with a link to a legitimate source and no
  text.

  A Project Gutenberg importer followed (`packages/importers/src/gutenberg.ts`,
  reading the "-images.html" edition). It leaves out Gutenberg's header and
  licence footer, makes chapters from the repeated heading level, keeps
  printed page numbers, and turns footnotes into notes. 46 books by Bunyan,
  Edwards, Moody, Müller, Hudson Taylor, Murray, Meyer, Simpson, Torrey,
  Ryle and Spurgeon (including Spurgeon's *Treasury of David*, volumes 1–2)
  are **shared** with every account, not private to the owner. The rule for
  shared books is stricter than "public domain in the US": first published
  before 1931, *and* every credited author, editor and illustrator died before
  1956, so the text is also free in life-plus-70 countries. Books with an
  editor whose dates are unknown are left out. Tozer (d. 1963) and Bosworth
  (d. 1958) fail that rule and stay links. Personal copies of anything else
  are a separate, owner-private upload feature.

* **1.4** is in place. The reading layer lives on each device and syncs:
  * Select text to highlight it in one of six colours (named by the user,
    e.g. "Promise"), or to bookmark the passage. Tap a highlight or a
    bookmark ribbon to change its colour, add a comment or note, tag it, or
    delete it.
  * "Marks" lists every highlight and bookmark across the library, newest
    first, with search (text, comments, tags, colour names) and filters by
    colour, tag and edition. It reads the device's own database, so it works
    offline. "Continue reading" on top returns to where reading stopped in
    each edition, on whichever device.
  * The reader remembers the first passage in view, per edition, and opens
    an edition there.
  * Sync: `/api/sync/push` accepts the study tables (`apps/api/src/study-sync.ts`).
    Anchors are written once and checked against the source text by the
    database; everything else is last-writer-wins on `updated_at`, and
    deletes are `deleted_at` so they travel to other devices. The device
    sends records before the records that refer to them (anchor, tag, then
    highlight, then tagging), whatever order the edits were made in.
  * Colours and tags have ids derived from the account and the colour slot
    or the tag's name, so two devices that both create "grace" offline make
    one tag, not a conflict. Default colours are dated 2000, so a rename on
    any device wins over a fresh device's defaults.
  * Migration 0007 adds the anchor's section and display label (shown in
    lists without the text loaded) and `updated_at`/`deleted_at` on colours
    and tags.

  Still to come: per-book downloads so the text itself opens offline (the
  marks already do), and re-anchoring after a text correction (anchors
  affected are already flagged "needs review").

* **1.5** is in place (the split pane, editor and autosave came with 1.0b):
  * Notes take a kind (observation, question, argument, interpretation,
    connection, quotation, idea).
  * A formatting toolbar sized for a finger: bold, italic, two heading
    levels, lists, quotation.
  * Every paragraph, heading, quotation and list item carries a stable
    block id (`data-block-id`, `writing/blockIds.ts`), synced with the body,
    for links and citations to point at.
  * **Versions** (`apps/api/src/revisions.ts`): the server keeps the text as
    it was before a change at most every ten minutes, before a merge, before
    a restore, and whenever "Save version" is used (with an optional name).
    Restoring puts the old text into the editor as an ordinary edit, so it
    syncs and merges like typing, and can itself be undone from the list.
    Versions need a connection; writing does not.
  * On a narrow screen (phone, portrait iPad) the workspace becomes two tabs,
    Read and Write. Both stay loaded, so switching keeps your place.
* **1.5b** is in place:
  * `GET /api/library/editions/:id/package` returns a whole edition (sections,
    passages with markup and canonical ranges, page labels) with a version
    (`passage count . sum of text_version`); `GET /api/library/package-versions`
    lets the device see which downloads are out of date.
  * The device keeps downloads in its local database (`local/offline.ts`),
    with an FTS5 index of folded text (accents, Hebrew points and case
    removed by `foldForSearch` in `@rlw/core`). A downloaded edition is read
    from the device even when online.
  * Offline, the reader lists only downloaded editions, references resolve
    locally with the same versification mapping, and search runs over the
    downloads (every word, matched as a word start).
  * The "Offline" view downloads, updates and removes editions, one at a time
    or a whole group, shows the space used, asks the browser for persistent
    storage, and on iPad/iPhone suggests adding the app to the Home Screen.
    The Bible packages are about 10–15 MB each on the device.
* **1.5c** is in place:
  * **Preaching mode** (`writing/Present.tsx`): **Present** in the editor opens
    the document full screen and read-only. Tap the lower part of the screen
    to go on, the upper part to go back; arrow, page and space keys (page
    turners, pedals) do the same. The top edge opens the controls: text size,
    spacing, margins, light/warm/dark, a heading outline, and an optional
    clock and elapsed timer. Settings are kept per device, the place in each
    document is remembered, and the screen is kept awake (Screen Wake Lock)
    where the browser allows it, with the Auto-Lock advice where it does not.
  * **Importing your own writing** (`writing/importFiles.ts`): Word (.docx),
    Markdown, plain text and HTML files become documents on the device
    (several at once, with a kind, a status and optionally a series). Only
    what the editor supports is kept (headings, paragraphs, lists,
    quotations, bold, italic, links); scripts and images are dropped. A
    leading top heading becomes the title. The original file is not kept.
    Older .doc files are refused with advice to save them as .docx.
  * **Series** (migration 0008): `writing.project` and `writing.project_item`
    now sync like the reading layer (newer change wins, deletes are marks).
    A document's place in a series has an id derived from the account,
    series and document, so the same move made on two devices offline
    agrees. The writing list filters by series and shows it in order, with
    up/down to reorder.
* **Personal uploads v1** (from Phase 2) is in place:
  * **Shelf** in the reader: upload a PDF with a text layer, an EPUB, HTML or
    plain text, with title, author, a shelf (theology, commentary…), language,
    and the rights stated before it is accepted (my own copy for private
    study; public domain with a reason; or an open licence with its name,
    link and credit line), plus "never send to the AI".
  * `POST /api/uploads` stores the original (content-addressed, as every
    original), registers a private edition (`uploaded_by_user`), and reads it
    in the background (`apps/api/src/uploads.ts`, parsers in
    `packages/importers/src/upload.ts`). The shelf shows it as reading, ready
    or failed with the reason; once ready it opens in the reader under "Your
    shelf" with highlights, search and offline downloads like any edition.
  * PDF: lines rebuilt from the text layer, running headers, footers and page
    numbers dropped, hyphenation repaired, paragraphs split at gaps and
    carried across pages, printed page labels kept, chapters from the
    outline (else every 20 pages). A scan without text is refused for now
    (OCR is Phase 3). EPUB: spine order, read as HTML; DRM is refused.
  * Migration 0009 gives the app role its first library writes, limited by
    row-level security to the user's own uploads: shared texts cannot be
    changed through the API, and an upload can never become shared. The
    database also enforces the storage quota (2 GB by default, `set-quota`).
  * Deleting an upload deletes your highlights, bookmarks and place in it;
    one cited in your writing cannot be deleted.
  * Uploading Word files is for your own writing (Writing → Import), not the
    shelf.

* **Projects and outlines (2.3).** A project is a sermon series, a book, an
  article series, a study or a general project. Its outline is the tree that
  `writing.project_item` always allowed: section headings of its own
  (`label`), documents, and, under research, bookmarks, highlights, notes and
  whole texts. Nothing is copied, and a document can sit in several projects.
  Entries for a document, bookmark, highlight or edition have ids derived
  from the project and the target, so two devices adding the same thing
  offline make one entry. Sync checks that everything named is the user's
  (or a readable edition), that a parent is in the same project, and that an
  entry's target never changes. The outline shows status and word counts per
  document; entries move up, down, into the entry above or out of their
  section; removing a section moves what was in it up. **Download
  manuscript** compiles the project into one Markdown file with footnotes
  numbered through the whole, and the export writes sections as folders.

* **Links and backlinks (2.4).** **Link…** in the editor inserts a link to
  another of your documents, or to one of its headings (a `docLink` node with
  the target's id and block id). A link always shows the target's current
  title, is struck through if the target is deleted, and opens the document
  at the heading, which flashes. Under each document, **Linked from** lists
  the documents that link to it; under each section in the reader, **Cited in
  your writing** lists its passages that your documents cite; the list of
  sources outside the library shows where each is cited. All of these are
  read from document bodies, never kept by hand: on the device, a local
  index is rebuilt each time a body is saved or synced; on the server,
  `writing.document_link` and `writing.document_citation` are rebuilt from
  `document.content` on every body sync (migration 0012), and again when a
  document or citation a body names arrives after the body. Links to
  anything the user cannot see are never stored. Fixed on the way: a body
  edit that only deleted text was not saved on the server (it compared state
  vectors, which deletions leave unchanged).

| Milestone | Contents | Depends on |
|---|---|---|
| 1.0 Scaffolding | Monorepo, CI (typecheck, lint, unit, `db/validation`), Docker Compose (Caddy + API + Postgres + worker), VPS provisioning, off-site backups, auth with owner account (invitations UI can wait; the schema is ready), RLS wiring, SQL migrations + generated Kysely types | — |
| 1.0b Local-first core | PWA shell + service worker, local SQLite (WASM/OPFS), change-log pull/push with outbox, Yjs document sync. **Built first, because offline writing cannot be retrofitted.** Includes an early on-iPad check of Home Screen install, offline storage and screen wake lock. | 1.0 |
| 1.1 Structured import | OSIS/USFM Bible importer (KJV, WEB, BSB, Robinson-Pierpont, SBLGNT, Hebrew MT, Brenton), ThML importer for the private CCEL NPNF volumes, rights metadata + terms snapshots, `bible_book` + versification data | 1.0 |
| 1.2 Reader | Library browser, edition reader (virtualised passages, section navigation, reference jump "Jn 3:5"), in-source and library search | 1.1 |
| 1.3 Anchors | `@app/core` anchor library (DOM ⇄ passage ⇄ code points) with exhaustive tests (overlaps, multi-passage, astral and combining characters) | 1.2 |
| 1.4 Reading layer | Highlights + styles, bookmarks, tags, reading position + "Continue reading", highlight/bookmark library views and search (all working offline) | 1.3, 1.0b |
| 1.5 Workspace + notes | Resizable split pane, Tiptap + Yjs editor with block ids, notes (+ note kinds), local autosave, revisions, mobile tab mode | 1.0b |
| 1.5b Offline reading | Edition packages, "Download for offline" per edition/collection, storage manager, offline full-text search (FTS5), persistent-storage request, iOS install prompt | 1.2, 1.0b |
| 1.5c Preaching mode + your own writing | Full-screen read-only presentation of any document on the iPad: large adjustable text, themes, tap or pedal page turns, screen kept awake, works offline (§2.6). Import of your own sermons and notes (.docx, Markdown, text, HTML) and sermon series | 1.5 |
| 1.6 Export v1 | Markdown + JSON-LD + CSL-JSON archive with a "Sources and licences" section (generated on the device, so it also works offline) | 1.4, 1.5 |

### Phase 2: citations and writing projects
Citation insert (quotation, citation, paraphrase), footnote rendering and
formatter, click-through navigation with context flash, verification workflow
and stale detection, projects + outline tree (sermon series, book chapters),
document statuses, backlinks ("cited in…", "linked from…"), document link
nodes.
Personal uploads v1: text, HTML, EPUB and PDF with a text layer, with rights
declaration, private shelf and quota (§4.6).
*Depends on 1.3–1.5.* **Completes MVP acceptance criteria 1–10.**

### Phase 3: document ingestion
Python worker, PDF text-layer extraction with geometry, pdf.js page view with
overlay highlights, OCR pipeline + confidence surfacing, verification view +
text correction, EPUB/HTML import, re-ingestion reconciliation +
re-anchoring job, ingestion quality dashboard.
*Depends on Phase 1 anchors.* PDF anchors reuse the same model, plus geometry.
(EPUB/HTML import already arrived with personal uploads in Phase 2.)

Built in four steps:

| Step | Contents |
|---|---|
| 3.1 Page view | Line geometry recorded when a PDF is read; the original pages drawn with pdf.js, highlights laid over them |
| 3.2 Scanned books | Python worker: Tesseract on scans, per-page and per-passage confidence, low-confidence text marked in the reader |
| 3.3 Checking text | Verification view (passage beside its page crop), text correction with history, re-anchoring of highlights and citations |
| 3.4 Re-import and quality | Re-ingestion that keeps passage ids and annotations, ingestion quality dashboard |

*Built in 3.1 (page view):* reading a PDF now keeps, for every line of
every passage, its code-point range in the passage text and its box on the
page in PDF points (`passage.geometry`), with the points where the PDF's runs
of text start, and each page's size (`page.width`, `page.height`). The
section passages API returns them. In the reader, **Pages** (shown for an
uploaded PDF) draws the original pages with pdf.js, only as they scroll into
view, and lays your highlights over them (`rangeRects` in `@rlw/core`:
positions inside a line are interpolated between the runs' starting points,
weighing letters by their width in a book face, so highlights in justified
text start and end on the right letters). Tapping a line opens that passage
in the text, flashing. The page view needs a connection (the PDF comes from
the server), so pdf.js is left out of the offline cache. PDFs uploaded
before 3.1 have no geometry: the view says so and suggests uploading again.
The Python worker is deferred to 3.2, where OCR needs it: born-digital PDFs
are still read in TypeScript, and the same reader will read the text layer
OCRmyPDF adds to a scan.

*Built in 3.2 (scanned books):* an uploaded PDF with no text layer is no
longer refused. It is marked `pdf_scanned` and its ingestion run waits as
`queued` (migration 0013). The **ingestion worker** (`workers/ingest`,
Python, its own container) claims it through `library.claim_ocr_job`, the
one place that sees every user's queue, then acts as the upload's owner
under the usual row-level security. It renders each page at 300 dpi with
PyMuPDF, reads it with Tesseract 5 (English, Greek, Latin or Hebrew by the
edition's language), and stores what it found as a content-addressed
`ocr_output` file: every line in PDF points with its words' start positions
and its confidence, each page's size, label and mean confidence, and the
PDF's outline. It reports progress on the run and marks it `ocr_done`. The
API claims finished runs (`library.claim_ocr_result`, every five seconds)
and builds the passages with the same code that reads born-digital PDFs, so
headings, paragraphs, running headers, page breaks and line geometry come
out the same, and the page view works for scans. Passages are
`ocr_unreviewed` with a confidence; pages record `text_origin = 'ocr'`,
the engine and their mean confidence. The reader says the text was read by
text recognition and not checked, and underlines passages below 90 %
confidence; the shelf shows the queue and progress, then the overall
confidence. A citation of such text starts as `needs_verification` (2.2).
Confidence is a hint, not a check: the recogniser can be sure of a wrong
word ("tree" for "free"), so 3.3's verification view is what makes a
quotation safe. Not done here: image clean-up before recognition (deskew,
despeckle, as OCRmyPDF does) and Kraken for polytonic Greek; both can be
added in the worker without changing anything else.

*Built in 3.3 (checking text):* **Check text** in the reader (for an
uploaded PDF) shows one passage at a time under the part of the original
page it was read from (pdf.js draws just the lines' box), with its status
and recognition confidence. The text can be corrected there, or marked as
matching the page (`POST /api/library/passages/:id/text`, status `verified`;
a stale `text_version` is refused). **Next to check** walks the passages not
yet checked. The text guard keeps every earlier wording
(`passage_revision`, `GET /api/library/passages/:id/revisions`), and any one
can be put back. Line boxes, markup and page breaks are carried to the new
text by aligning the old and new characters (`offsetMap`, `remapGeometry`
in `@rlw/core`), so the page view still lines up. Every mark and citation
over the passage is then found again from its quoted words and context
(`relocateAnchor`): one that is found moves with the text (`reanchored`);
one over words that were themselves corrected is flagged `needs_review`.
Its owner sees what it was made on and can **Keep on the corrected words**
(`POST /api/study/anchors/:id/accept`): its ends are carried through the
correction, and a quotation of it takes the corrected words and must be
checked again. Only the owner of an uploaded book can correct it
(row-level security), and a licence-locked edition refuses in its guard.

*Built in 3.4 (re-import and quality):* **Read again** on the shelf reads a
book's stored file again, or a better copy sent in its place
(`POST /api/uploads/:id/reread`; a scan goes back to the ingestion worker,
whose claim now takes ready editions, migration 0014). The text you have
stays readable meanwhile. The new reading is merged into the edition
(`apps/api/src/reread.ts`): passages are matched to the old ones
(`alignPassages` in `@rlw/core`: passages whose text is unique on both
sides first, in order, then the rest by trigram likeness, threshold 0.5),
and a matched passage keeps its id, so marks, citations and reading places
on it stay. Its old wording is kept as a `reingest` revision; a passage you
corrected or checked keeps your text, with the new line positions carried
onto it. Marks over changed text are found again as after a correction. An
old passage with no match is removed, unless a mark on it cannot be moved:
then it is kept in its old place (without page positions) and the mark is
flagged for review. Sections are rebuilt, and marks and reading places
follow their passages into them; the edition's text version goes up, so
downloaded copies fetch the new text. The run's metrics record what
happened (changed, added, removed, kept, corrections kept, marks moved or
needing review), and the shelf says so. **Quality** on the shelf is one row
per book: how it was read and with what confidence, pages with no text,
passages not yet checked (and uncertain ones), corrected and checked
passages, how much of the text has page positions, marks to review, and
when it was last read.

### Phase 4: AI research
Chunking + embedding jobs, hybrid search UI, grounded Q&A with evidence
panel, compare-authors-on-a-passage, summarise-section, project-aware
suggestions, provider adapters (Groq free tier → Claude Haiku 5.5, per §6.6),
per-user monthly limits and usage page, owner's limit settings.
*Depends on Phases 1–2; best after 3 so scanned material is included.*

This is the last phase of the plan; the MVP criteria below were met by
Phases 1–2. It is built in four milestones:

| Milestone | Scope |
|---|---|
| 4.1 Semantic search | Chunks along passage boundaries, local embeddings, hybrid (words + meaning) search |
| 4.2 Ask | Grounded answers with an evidence panel and server-side quotation checks; Groq free tier, then Claude Haiku |
| 4.3 Usage and limits | Each user's usage page; the owner's limit settings |
| 4.4 Research tools | Compare authors on a passage, summarise a section, project-aware suggestions, Insert with AI provenance |

*Built in 4.1 (semantic search):* the embedding model is
multilingual-e5-small (384 dimensions, ~130 MB quantised), run in the API
process with transformers.js, so embeddings cost nothing and no text leaves
the server. It was chosen by measurement: on a small set of Gospel
questions it found the right passage first as often as bge-m3 (560 MB,
3.5× slower) and more often than multilingual-e5-base, and it runs at
about 25 chunks a second on four cores (the KJV, 4,389 chunks, in three
minutes). Chunks are runs of passages of about 1,000 characters
(`chunkPassages` in `@rlw/core`), never splitting a passage or crossing a
section, and a heading starts one; smaller chunks did not retrieve better.
Each chunk has a content hash, so after a correction or a re-read only the
chunks that changed are embedded again; `ai.chunk_state` records which text
version, chunker and model an edition was indexed from (migration 0015,
with the HNSW index for model 1). The shared library is embedded once with
`pnpm --filter @rlw/api embed` (or `node dist/embed.js` in the container);
users' uploads are embedded by the API in the background, as their owner,
under row-level security. Search is hybrid by default: the full-text hits
and the nearest chunks are fused by reciprocal rank (k = 60); a chunk that
contains word hits strengthens them, and one that does not is shown by its
first passage, as the range of passages it covers, labelled **related**.
Only the ten closest such chunks within 0.03 of the best similarity are
kept (the model's scores sit close together), and in a whole-library
search one edition gives at most eight hits. `mode=words` gives the old
search; `EMBEDDINGS=off` turns semantic search off. The model is
downloaded into `MODEL_DIR` (a volume) the first time it is used.

*Built in 4.2 (Ask):* `apps/api/src/ask.ts` and the reader's Ask panel
(`reader/Ask.tsx`). A question retrieves the eight chunks nearest it
(semantic search; full-text matches when embeddings are off), optionally
within one book, and gives them to the model with handles `[P1]`…`[P8]`.
Groq's free tier answers in JSON (`text` with handles, `evidence` with
handle and quotation); Claude Haiku 5.5 answers through the Messages API's
citations, one document per source. Either way the server checks the
evidence: a handle it did not give is dropped from the answer, and a
quotation must occur in its source word for word (only white space may
differ, e.g. a line break between passages). Every piece of evidence
becomes an anchor on the quoted words, or on the whole source when nothing
was quoted (`study.anchor.origin = 'ai'`), and an `ai.evidence` row with
`quote_verified`; the answer's handles become markers `[1]`, `[2]` in the
order first used. The retrieval (sources, scores, dropped handles) is kept
in `ai.message.retrieval`. Providers come from `ai.routes` (migration
0016: every eligible provider in priority order, where `ai.route` gave
only the first; a user without an `ai.budget` row has the default $2 a
month); one whose key is not configured is skipped; a 429 blocks it until
its `retry-after`; every attempt is metered in `ai.usage`. With no
passages to go on, the answer says so without calling a model. In the
panel, answers are set apart (dashed rule, "AI answer" label), an
unverified quotation is marked "unsupported", each piece of evidence opens
in the reader, and Insert puts the answer into the open document under an
`aiText` mark (`data-provenance="ai"`), never the user's own text.

*Built in 4.3 (usage and limits):* `apps/api/src/usage.ts` and the Ask
panel's Usage view (`reader/AiUsage.tsx`). Everyone sees their own month
by service (answers, times the service was busy, failures, tokens, cost),
recent months, and a meter against their limit; the Ask panel warns from
80% of the limit. The owner sees everyone's spending and sets each
person's monthly limit and "ask before paid" (`PUT /api/ai/budgets/:id`,
creating the budget row when needed). Usage rows carry tokens and cost
only, so the owner's view (`owner_reads` policy on `ai.usage`, migration
0017) shows no one's questions. With "ask before paid", when the free
service cannot take a question the API answers 409 `confirm_paid` with the
model and the most the answer could cost, and the panel asks before
sending it again with `allow_paid`.

*Built in 4.4 (research tools):* the research tools run through Ask's
pipeline (`POST /api/ai/ask` with a `task` instead of a question), so they
get the same routing, limits, evidence checks, anchors and Insert with AI
provenance. **Compare authors** (from a selection in the reader) gives the
passage as P1, then what other books say about it: passages tied to the
same verses (`canon_range` overlap), then the nearest passages by meaning,
outside Scripture, at most two per book; each titled with its author. The
model is asked to say what each author makes of it and where they agree and
differ, attributing nothing a source does not say. **Summarise** (reader
toolbar) gives a section's own text in order, up to 14,000 characters (its
beginning, saying so, when longer). **Sources** in the writing pane
(`GET /api/ai/suggestions`, `apps/api/src/suggest.ts`) suggests passages
related to the document's project, title and latest words, leaving out what
the project already cites, at most three per book. It uses only the local
embedding model, so it costs nothing and sends nothing anywhere.

### MVP acceptance criteria → where they are met

| # | Criterion | Milestone |
|---|---|---|
| 1 | Open and navigate a source | 1.2 |
| 2 | Writing document beside source | 1.5 |
| 3 | Highlight a passage | 1.4 |
| 4 | Bookmark + note | 1.4 |
| 5 | Return to the same reading position | 1.4 |
| 6 | Search highlights and bookmarks | 1.4 |
| 7 | Insert quotation with linked citation | 2 |
| 8 | Click citation → exact passage | 2 |
| 9 | Notes independent of projects | 1.5 |
| 10 | Sermon/article linked to sources and notes | 2 |

---

## 8. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| DOM ⇄ offset mapping bugs (UTF-16 vs code points, combining marks, markup spans) | Highlights land on wrong words | Single shared library, property-based tests, DB trigger rejects mismatched `exact` |
| Source licensing (site-claimed formatting copyright, trademarks, attribution duties, user uploads) | Legal exposure; unusable data | Database-enforced rights rules (S16), terms snapshots, CCEL texts private until permission, automatic attribution, private-only uploads, lawyer review before inviting users |
| Versification differences (Psalms LXX/MT, Malachi 4, Joel, deuterocanon) | Cross-edition queries miss or mis-match verses | `edition.versification` + `library.versification_rule` (SIL's Paratext mappings, MIT): every passage keeps its own numbering (`canon_range`) and the English one (`kjv_range`), and cross-edition queries compare `kjv_range` |
| OCR quality on polytonic Greek and 19th-century typefaces | Poor search, wrong quotations | Confidence surfacing, verification view, Kraken option, `needs_verification` default |
| Re-ingestion orphaning annotations | Lost work | Key/hash/fuzzy passage matching, anchor drift view, `needs_review` instead of silent moves |
| AI hallucinated quotations or sources | Undermines trust, the product's core promise | Retrieval-only handles, server-side verbatim checks, evidence storage, no auto-insertion |
| Editor complexity (footnotes, citations, large manuscripts) | Slow Phase 2 | ProseMirror/Tiptap with a small custom schema. Documents are chapters, not whole books. |
| Postgres full-text ranking quality | Mediocre search relevance | Facets + trigram now. BM25 (`pg_search`) or external index later behind the same API. |
| Scope creep before the MVP | Never ships | Phases gated by the MVP criteria table |
| Sync bugs (lost or duplicated offline edits) | Lost work, the worst failure for a writing tool | Client UUIDs + idempotent pushes, Yjs for text, revision snapshot before large merges, sync test suite with simulated offline devices, sync failures reported from devices (`core.client_error`) |
| Browser storage eviction (especially iOS Safari) | Downloaded sources or unsynced writing lost | Persistent-storage request, Home Screen install prompt, unsynced-changes warning, Tauri/Capacitor wrapper as an escape hatch |
| Free AI tier changes or disappears | Assistant stops working or quality drops | Provider adapters + automatic fallback to a cheap paid model under a monthly cap |
| Single VPS failure | Sync and AI unavailable | Offline-first app keeps working; off-site backups, an automatic monthly restore check (`scripts/restore-check.sh`) that alerts on failure, and a restore onto a fresh VPS in under an hour |

## 9. Decisions

All Phase 0 questions are settled:

| Question | Decision | Effect on the design |
|---|---|---|
| Hosting | Cheap and reliable | One ≈ $5–7/month VPS + off-site backups (§2.2, §2.4) |
| Texts | No paid licences; public domain + open licences, handled correctly | Rights rules enforced by the database (§4.5) |
| CCEL (Church Fathers) | Used under CCEL's non-profit terms; no separate request | Owner-private editions with CCEL credited; revisit only when inviting the first user (§4.5) |
| First import | KJV, WEB, BSB, Robinson-Pierpont 2018, SBLGNT, Hebrew MT (eBible), Brenton LXX; NPNF¹ 7, NPNF¹ 14, NPNF² 7 | Milestone 1.1 |
| AI | Groq free tier first; Claude Haiku 5.5 when limits are hit, automatically, within **$2/month**; per-user metering | `ai.route` + `ai.budget` (default $2, `ask_before_paid = false`) + `ai.usage` (§6.6) |
| Offline | Reading by download; writing offline always | Local-first PWA with sync (§2.5), built in Phase 1 |
| Devices | Laptop + iPad | iPad split screen in landscape, Home Screen install, **preaching mode** (§2.6) |
| Users | Just you now; later invitation-only, private workspaces | Owner/member roles, invitations, RLS isolation (§2.4) |
| Shared library | All users read the same public-domain library; bookmarks, notes, highlights, writing and uploads are each user's own | Base library shared read-only; everything else private (§2.4, §4.6) |
| Uploads | Users can add their own documents | Private shelf, rights declared at upload, quota (§4.6) |

**Next:** Phase 1, starting with milestone 1.0 (project scaffolding, server
setup, backups) and 1.0b (the local-first core).
