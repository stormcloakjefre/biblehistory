-- =============================================================================
-- Personal Research Library & Writing Workspace — reference schema (Phase 0)
--
-- PostgreSQL 16+, extensions: pg_trgm, unaccent, btree_gist, vector (pgvector).
--
-- This file is the *architecture* schema: it exists to prove that the
-- source-location / citation model holds together. It is exercised by
-- db/validation/scenarios.sql. The production schema will be generated from
-- the ORM (Drizzle) definitions in Phase 1 and must stay equivalent to this.
--
-- Layering (one Postgres schema per layer, never blurred):
--   core     users
--   library  source content: works, editions, files, pages, sections, passages
--            (the source of truth; user data never lives here)
--   study    the user's reading layer: anchors, highlights, bookmarks,
--            reading position, tags
--   writing  the user's own words: notes, documents, projects, citations
--   ai       retrieval chunks, embeddings, AI conversations and their evidence
--
-- Conventions
--   * Every id is a UUID. Ids are the identity; human keys are for display,
--     import reconciliation and URLs.
--   * Passage text is stored NFC-normalised. Character offsets everywhere are
--     Unicode code points into passage.text (NOT UTF-16 units, NOT bytes).
--   * "Exclusive arc" tables use nullable typed FKs + num_nonnulls() = 1, so
--     referential integrity is kept without polymorphic string ids.
-- =============================================================================

create extension if not exists pg_trgm;
create extension if not exists unaccent;
create extension if not exists btree_gist;
create extension if not exists vector;

create schema if not exists core;
create schema if not exists library;
create schema if not exists study;
create schema if not exists writing;
create schema if not exists ai;

-- Full-text config for Greek / Latin / Hebrew / mixed text: no stemming,
-- accents folded for matching (display text is never altered).
create text search configuration library.simple_unaccent (copy = pg_catalog.simple);
alter text search configuration library.simple_unaccent
  alter mapping for hword, hword_part, word with unaccent, simple;

-- -----------------------------------------------------------------------------
-- core
-- -----------------------------------------------------------------------------
-- Gated, private workspaces: no public sign-up. The owner invites people; each
-- user's notes, writing, annotations, uploads and AI history are invisible to
-- every other user (row-level security below). The only thing users share is
-- the read-only base library of rights-cleared texts.
create table core.app_user (
  id                   uuid primary key default gen_random_uuid(),
  email                text not null unique,
  display_name         text not null,
  role                 text not null default 'member' check (role in ('owner','member')),
  storage_quota_bytes  bigint not null default 2147483648,   -- 2 GiB of personal uploads
  created_at           timestamptz not null default now(),
  disabled_at          timestamptz
);
create unique index one_owner on core.app_user ((true)) where role = 'owner';

create table core.invitation (
  id           uuid primary key default gen_random_uuid(),
  email        text not null,
  token_hash   bytea not null unique,         -- only the hash of the emailed token is stored
  invited_by   uuid not null references core.app_user,
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  accepted_by  uuid references core.app_user
);
-- Sessions, passkeys, OAuth links are owned by the auth library (Phase 1).

-- -----------------------------------------------------------------------------
-- library — bibliographic layer
-- -----------------------------------------------------------------------------
create table library.person (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,              -- 'Augustine of Hippo'
  sort_name     text,                       -- 'Augustine, Saint, Bishop of Hippo'
  dates_display text,                       -- '354–430'
  note          text
);

-- A Work is the abstract intellectual work ("Tractates on the Gospel of John").
create table library.work (
  id                uuid primary key default gen_random_uuid(),
  owner_user_id     uuid references core.app_user,   -- null = shared library
  title             text not null,
  short_title       text,
  kind              text not null default 'other'
                    check (kind in ('scripture','patristic','theology','commentary',
                                    'history','liturgy','reference','other')),
  original_language text,                   -- BCP 47: 'grc','la','hbo','syc','en'
  composed_from     smallint,               -- year, negative = BC; estimated
  composed_to       smallint,
  date_display      text,                   -- 'c. 406–420'; free text, never invented
  ref_scheme        text,                   -- how passages are cited: 'osis', 'Aug.Tract.Io'
  note              text,
  created_at        timestamptz not null default now()
);

create table library.work_author (
  work_id      uuid not null references library.work on delete cascade,
  person_id    uuid not null references library.person,
  attribution  text not null default 'certain'
               check (attribution in ('certain','traditional','disputed',
                                      'pseudonymous','unknown')),
  seq          smallint not null default 1,
  primary key (work_id, person_id)
);

-- An Edition is one concrete text of a work: a translation, a critical
-- edition, a specific printed volume, a specific PDF. Annotations attach to an
-- edition and never silently move to another one.
create table library.edition (
  id                 uuid primary key default gen_random_uuid(),
  work_id            uuid not null references library.work,
  owner_user_id      uuid references core.app_user,   -- null = shared library
  title              text not null,
  abbreviation       text,                    -- 'KJV', 'NPNF1 7'
  language           text not null,           -- language of THIS text
  edition_statement  text,                    -- 'Revised edition, 1888'
  publisher          text,
  publication_place  text,
  publication_year   smallint,
  series             text,                    -- 'Nicene and Post-Nicene Fathers, Series 1'
  volume             text,
  csl                jsonb not null default '{}',  -- CSL-JSON item for citation styles
  versification      text,                    -- Bible only: 'KJV','LXX','Vulgate','MT'
  fts_config         regconfig not null default 'english',
  -- acquisition & rights (source-level, mandatory)
  source_url         text,
  acquisition_note   text,
  acquired_at        date,
  license_status     text not null
                     check (license_status in ('public_domain','open_license','licensed',
                                               'personal_copy','unknown')),
  license_name       text,                    -- 'CC BY 4.0'
  license_url        text,
  rights_note        text,
  rights_basis       text,      -- why we may use it: 'US public domain: published 1888'
  attribution_text   text,      -- exact credit line, incl. copyright notice, printed wherever required
  share_alike        boolean not null default false,  -- CC BY-SA: adaptations must carry the same licence
  text_locked        boolean not null default false,  -- trademark / licence forbids altering the text (e.g. WEB)
  terms_file_id      uuid,      -- snapshot of the source's terms page at download time (→ source_file)
  rights_reviewed_at timestamptz,
  rights_reviewed_by uuid references core.app_user,
  -- content state
  format             text not null
                     check (format in ('structured','html','text','epub',
                                       'pdf_text','pdf_scanned','images')),
  text_version       integer not null default 1,   -- bumps on any passage text change
  status             text not null default 'pending'
                     check (status in ('pending','ingesting','ready','needs_review',
                                       'failed','archived')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  -- Rights rules, enforced by the database rather than by good intentions:
  -- open licences must carry their attribution and licence link;
  constraint open_license_attributed check (
    license_status <> 'open_license'
    or (attribution_text is not null and license_name is not null and license_url is not null)),
  -- nothing becomes visible to all users unless it is public domain or openly
  -- licensed AND someone has reviewed the rights (personal copies stay private);
  constraint shared_requires_cleared_rights check (
    owner_user_id is not null
    or (license_status in ('public_domain','open_license')
        and rights_basis is not null and rights_reviewed_at is not null)),
  -- every text, shared or uploaded, states its basis before it can be read.
  constraint ready_requires_basis check (status <> 'ready' or rights_basis is not null)
);
create index on library.edition (work_id);
-- (edition.terms_file_id → source_file is added after source_file exists)

create table library.edition_contributor (
  edition_id  uuid not null references library.edition on delete cascade,
  person_id   uuid not null references library.person,
  role        text not null check (role in ('translator','editor','reviser',
                                            'annotator','transcriber')),
  seq         smallint not null default 1,
  primary key (edition_id, person_id, role)
);

create table library.collection (
  id             uuid primary key default gen_random_uuid(),
  owner_user_id  uuid references core.app_user,
  name           text not null,
  description    text
);
create table library.collection_edition (
  collection_id  uuid not null references library.collection on delete cascade,
  edition_id     uuid not null references library.edition on delete cascade,
  primary key (collection_id, edition_id)
);

-- -----------------------------------------------------------------------------
-- library — files, ingestion, physical pages
-- -----------------------------------------------------------------------------
-- Original files are immutable and content-addressed in object storage.
create table library.source_file (
  id                 uuid primary key default gen_random_uuid(),
  edition_id         uuid not null references library.edition on delete restrict,
  role               text not null check (role in ('original','ocr_output','page_image',
                                                    'derived_text','cover','offline_package',
                                                    'terms_snapshot')),
  sha256             bytea not null,
  storage_key        text not null,          -- 'sha256/ab/cd/abcd…'
  media_type         text not null,
  byte_size          bigint not null,
  original_filename  text,
  created_at         timestamptz not null default now(),
  unique (edition_id, role, sha256)
);

-- Downloadable offline bundle of one edition at one text_version (SQLite file
-- with sections + passages + markup + page labels; page images optional).
-- A client holding an older text_version re-downloads; anchors it made in
-- the meantime are reconciled by the anchor guard (needs_review path).
create table library.edition_package (
  id                    uuid primary key default gen_random_uuid(),
  edition_id            uuid not null references library.edition on delete cascade,
  text_version          integer not null,
  includes_page_images  boolean not null default false,
  file_id               uuid not null references library.source_file,
  created_at            timestamptz not null default now(),
  unique (edition_id, text_version, includes_page_images)
);

alter table library.edition add foreign key (terms_file_id) references library.source_file;

create table library.ingestion_run (
  id                     uuid primary key default gen_random_uuid(),
  edition_id             uuid not null references library.edition on delete cascade,
  pipeline_version       text not null,
  status                 text not null default 'running'
                         check (status in ('running','succeeded','failed','superseded')),
  started_at             timestamptz not null default now(),
  finished_at            timestamptz,
  resulting_text_version integer,
  metrics                jsonb not null default '{}', -- pages, passages, ocr mean/min conf, low-conf pages
  log                    text
);

-- Physical pages (PDF / scans / printed-page references). Independent of the
-- logical section tree: a passage can cross a page break, a page can hold
-- many passages.
create table library.page (
  id                   uuid primary key default gen_random_uuid(),
  edition_id           uuid not null references library.edition on delete cascade,
  page_index           integer not null check (page_index >= 0),  -- physical, 0-based
  page_label           text,           -- printed label ('84', 'xii'); null if unknown — never guessed
  source_file_id       uuid references library.source_file,
  image_file_id        uuid references library.source_file,
  width                real,
  height               real,
  text_origin          text not null default 'none'
                       check (text_origin in ('born_digital','ocr','transcribed','none')),
  ocr_engine           text,
  ocr_mean_confidence  real,
  unique (edition_id, page_index)
);

-- -----------------------------------------------------------------------------
-- library — logical structure and passages
-- -----------------------------------------------------------------------------
create table library.bible_book (
  num        smallint primary key,       -- canonical order used in canon_range encoding
  osis       text not null unique,       -- 'John'
  name       text not null,
  testament  text not null check (testament in ('OT','NT','DC'))
);

-- Bible canonical ordinal: BBCCCVVV (book, chapter, verse) as one integer, so
-- that verse ranges are integer ranges and overlap is an indexed && query.
create function library.bible_ord(book smallint, chapter integer, verse integer)
returns integer language sql immutable strict parallel safe
as $$ select book * 1000000 + chapter * 1000 + verse $$;

create table library.section (
  id          uuid primary key default gen_random_uuid(),
  edition_id  uuid not null references library.edition on delete cascade,
  parent_id   uuid references library.section on delete cascade,
  seq         integer not null,          -- document order among all sections of the edition
  kind        text not null,             -- 'book','chapter','tractate','homily','part','heading'
  label       text,                      -- 'John', '3', 'Tractate XII'
  title       text,
  work_id     uuid references library.work,  -- set when a volume contains several works
  canon_ref   text,                      -- 'John.3', 'Aug.Tract.Io.12'
  unique (edition_id, seq),
  unique (edition_id, id)
);

-- The passage is the atomic addressable unit of a text: a verse, a paragraph,
-- a heading, a poetry line, a PDF text block. Everything the user touches is
-- expressed as (passage, code-point offset).
create table library.passage (
  id              uuid primary key default gen_random_uuid(),
  edition_id      uuid not null references library.edition on delete restrict,
  section_id      uuid,
  seq             integer not null,       -- reading order within the edition (may be renumbered)
  passage_key     text not null,          -- stable human key: 'John.3.16', 'tr12.p5', 'pg0084.b03'
  kind            text not null check (kind in ('verse','paragraph','heading','line',
                                                'note','block')),
  text            text not null,          -- NFC plain text
  markup          jsonb not null default '[]',   -- inline spans [{start,end,type,attrs}] over text
  text_hash       bytea not null,         -- sha256(text), maintained by trigger
  text_version    integer not null default 1,
  text_status     text not null default 'as_ingested'
                  check (text_status in ('as_ingested','ocr_unreviewed',
                                         'user_corrected','verified')),
  ocr_confidence  real,
  -- physical location (page_index values of library.page)
  page_start      integer,
  page_end        integer,
  page_breaks     jsonb not null default '[]',   -- [{"offset":312,"page_index":85}]
  geometry        jsonb,                         -- [{"page_index":84,"start":0,"end":61,"bbox":[x,y,w,h]}]
  -- cross-edition identity
  canon_ref       text,                   -- 'John.3.16' | 'Aug.Tract.Io.12.5'
  canon_range     int4range,              -- Bible: [bible_ord(start), bible_ord(end)]
  fts_config      regconfig not null default 'english',
  tsv             tsvector generated always as (to_tsvector(fts_config, text)) stored,
  check (text = normalize(text, NFC)),
  check (page_end is null or page_end >= page_start),
  unique (edition_id, passage_key),
  unique (edition_id, seq) deferrable initially deferred,
  unique (edition_id, id),
  foreign key (edition_id, section_id) references library.section (edition_id, id),
  foreign key (edition_id, page_start) references library.page (edition_id, page_index),
  foreign key (edition_id, page_end)   references library.page (edition_id, page_index)
);
create index passage_section_idx on library.passage (section_id);
create index passage_tsv_idx     on library.passage using gin (tsv);
create index passage_trgm_idx    on library.passage using gin (text gin_trgm_ops);
create index passage_canon_idx   on library.passage using gist (canon_range);

-- History of every text change to a passage (re-ingestion, OCR correction).
create table library.passage_revision (
  id            uuid primary key default gen_random_uuid(),
  passage_id    uuid not null references library.passage on delete cascade,
  text_version  integer not null,
  text          text not null,
  text_hash     bytea not null,
  reason        text not null check (reason in ('reingest','ocr_correction','user_correction')),
  created_by    uuid references core.app_user,
  created_at    timestamptz not null default now(),
  unique (passage_id, text_version)
);

create function library.passage_text_guard() returns trigger language plpgsql as $$
declare reason text := coalesce(nullif(current_setting('app.text_change_reason', true), ''), 'user_correction');
begin
  new.text_hash := sha256(convert_to(new.text, 'UTF8'));
  if tg_op = 'UPDATE' and new.text is distinct from old.text then
    if reason <> 'reingest' and (select text_locked from library.edition where id = new.edition_id) then
      raise exception 'edition text is locked (licence/trademark forbids altering it); re-import from the official source instead';
    end if;
    insert into library.passage_revision (passage_id, text_version, text, text_hash, reason, created_by)
    values (old.id, old.text_version, old.text, old.text_hash,
            reason, nullif(current_setting('app.user_id', true), '')::uuid);
    new.text_version := old.text_version + 1;
    update library.edition set text_version = text_version + 1, updated_at = now()
     where id = new.edition_id;
  end if;
  return new;
end $$;
create trigger passage_text_guard before insert or update of text on library.passage
  for each row execute function library.passage_text_guard();

-- -----------------------------------------------------------------------------
-- study — the user's reading layer
-- -----------------------------------------------------------------------------
-- An Anchor is the one location primitive: a (possibly collapsed) range from
-- (start_passage, start_offset) to (end_passage, end_offset) inside ONE
-- edition, plus a W3C-style TextQuoteSelector (exact/prefix/suffix) for
-- robust re-anchoring. Highlights, bookmarks, citations, AI evidence and
-- note→passage links all point at anchors.
create table study.anchor (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references core.app_user,
  edition_id         uuid not null references library.edition,
  start_passage_id   uuid not null,
  start_offset       integer not null check (start_offset >= 0),
  end_passage_id     uuid not null,
  end_offset         integer not null check (end_offset >= 0),
  exact              text not null,               -- the selected text at creation
  prefix             text not null default '',    -- up to ~32 code points of context
  suffix             text not null default '',
  start_text_version integer not null,      -- passage text_version the anchor was made against
  end_text_version   integer not null,      -- (client sends it; defaults to current on the server)
  canon_range        int4range,                   -- derived; enables cross-edition queries
  origin             text not null default 'user' check (origin in ('user','ai','import')),
  status             text not null default 'ok'
                     check (status in ('ok','reanchored','needs_review')),
  created_at         timestamptz not null default now(),
  foreign key (edition_id, start_passage_id) references library.passage (edition_id, id),
  foreign key (edition_id, end_passage_id)   references library.passage (edition_id, id)
);
create index anchor_start_idx on study.anchor (start_passage_id);
create index anchor_end_idx   on study.anchor (end_passage_id);
create index anchor_canon_idx on study.anchor using gist (canon_range);
create index anchor_user_idx  on study.anchor (user_id, edition_id);

-- Resolve the CURRENT text covered by an anchor. Passages are joined with a
-- single '\n'; the client core library uses the identical rule.
create function study.resolve_text(
  p_edition uuid, p_start uuid, p_start_off int, p_end uuid, p_end_off int)
returns text language sql stable as $$
  with b as (
    select s.seq as s_seq, e.seq as e_seq
      from library.passage s, library.passage e
     where s.id = p_start and e.id = p_end
  )
  select string_agg(
           case
             when p.id = p_start and p.id = p_end then substr(p.text, p_start_off + 1, p_end_off - p_start_off)
             when p.id = p_start then substr(p.text, p_start_off + 1)
             when p.id = p_end   then substr(p.text, 1, p_end_off)
             else p.text
           end, E'\n' order by p.seq)
    from library.passage p, b
   where p.edition_id = p_edition and p.seq between b.s_seq and b.e_seq
$$;

create function study.anchor_guard() returns trigger language plpgsql as $$
declare s library.passage; e library.passage; resolved text;
begin
  select * into s from library.passage where id = new.start_passage_id;
  select * into e from library.passage where id = new.end_passage_id;
  new.start_text_version := coalesce(new.start_text_version, s.text_version);
  new.end_text_version   := coalesce(new.end_text_version, e.text_version);
  if s.edition_id <> new.edition_id or e.edition_id <> new.edition_id then
    raise exception 'anchor: passages belong to a different edition';  -- also enforced by composite FK
  end if;
  if s.seq > e.seq or (s.id = e.id and new.start_offset > new.end_offset) then
    raise exception 'anchor: start is after end';
  end if;
  -- An anchor created OFFLINE against a downloaded copy may reach the server
  -- after the passage text was corrected. The user's work is kept, but it is
  -- never trusted: it is stored with the version it was made against and
  -- flagged needs_review, so the re-anchoring job handles it (see anchor_drift).
  if tg_op = 'INSERT'
     and (new.start_text_version < s.text_version or new.end_text_version < e.text_version) then
    if new.exact = '' and new.start_offset <> new.end_offset then
      raise exception 'anchor: offline anchor without exact text';
    end if;
    new.status := 'needs_review';
  else
    if new.start_offset > char_length(s.text) or new.end_offset > char_length(e.text) then
      raise exception 'anchor: offset beyond passage length';
    end if;
    resolved := study.resolve_text(new.edition_id, s.id, new.start_offset, e.id, new.end_offset);
    if resolved is distinct from new.exact then
      raise exception 'anchor: exact text does not match source (got %)', resolved;
    end if;
    new.start_text_version := s.text_version;
    new.end_text_version   := e.text_version;
  end if;
  if s.canon_range is not null and e.canon_range is not null then
    new.canon_range := int4range(lower(s.canon_range), upper(e.canon_range));
  end if;
  return new;
end $$;
create trigger anchor_guard before insert or update of start_passage_id, start_offset,
  end_passage_id, end_offset, exact on study.anchor
  for each row execute function study.anchor_guard();

-- Anchors whose source text has changed under them (OCR correction,
-- re-ingestion). The re-anchoring job reads this; the UI shows these as
-- "needs review" rather than silently pointing at different words.
create view study.anchor_drift as
  select a.id as anchor_id, a.user_id, a.exact,
         study.resolve_text(a.edition_id, a.start_passage_id, a.start_offset,
                            a.end_passage_id, a.end_offset) as current_text
    from study.anchor a
    join library.passage s on s.id = a.start_passage_id
    join library.passage e on e.id = a.end_passage_id
   where s.text_version <> a.start_text_version or e.text_version <> a.end_text_version;

create table study.reading_position (
  user_id      uuid not null references core.app_user,
  edition_id   uuid not null,
  passage_id   uuid not null,
  char_offset  integer not null default 0,
  device_label text,
  updated_at   timestamptz not null default now(),
  primary key (user_id, edition_id),
  foreign key (edition_id, passage_id) references library.passage (edition_id, id)
);

create table study.highlight_style (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references core.app_user,
  name      text not null,          -- 'Christology'
  color     text not null,          -- '#f5d76e'
  meaning   text,
  sort_key  text collate "C" not null default 'm',
  unique (user_id, name)
);

create table study.highlight (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references core.app_user,
  anchor_id   uuid not null unique references study.anchor,
  style_id    uuid references study.highlight_style,
  comment     text,                 -- short marginal annotation
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table study.bookmark (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references core.app_user,
  anchor_id   uuid not null references study.anchor,
  kind        text not null default 'passage' check (kind in ('passage','resume')),
  title       text,
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table study.tag (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references core.app_user,
  name      text not null,
  parent_id uuid references study.tag
);
create unique index tag_name_uq on study.tag (user_id, lower(name));

-- -----------------------------------------------------------------------------
-- writing — the user's own words
-- -----------------------------------------------------------------------------
create table writing.project (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references core.app_user,
  title        text not null,
  description  text,
  kind         text not null default 'general'
               check (kind in ('general','sermon_series','book','article_series','study')),
  status       text not null default 'idea'
               check (status in ('idea','researching','drafting','revising','complete','archived')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Notes and long-form writing share one table: same editor, same citations,
-- same links, same revisions. A note can be promoted to a draft by changing kind.
create table writing.document (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references core.app_user,
  kind          text not null
                check (kind in ('note','sermon','article','blog_post','essay','paper',
                                'chapter','manuscript','outline','other')),
  note_kind     text check (note_kind in ('observation','question','argument',
                                          'interpretation','connection','quotation','idea')),
  title         text not null default '',
  status        text not null default 'idea'
                check (status in ('idea','researching','drafting','revising','complete','archived')),
  ydoc          bytea,          -- Yjs CRDT state: source of truth for the body (offline merge)
  content       jsonb not null default '{"type":"doc","content":[]}', -- ProseMirror JSON projection of ydoc
  content_text  text not null default '',       -- plain text projection for search
  version       integer not null default 1,     -- optimistic concurrency
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  tsv           tsvector generated always as (
                  setweight(to_tsvector('english', title), 'A') ||
                  setweight(to_tsvector('english', content_text), 'B')) stored,
  check (note_kind is null or kind = 'note')
);
create index document_tsv_idx on writing.document using gin (tsv);
create index document_user_idx on writing.document (user_id, kind, updated_at desc);

create table writing.document_revision (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references writing.document on delete cascade,
  version       integer not null,
  content       jsonb not null,
  content_text  text not null,
  reason        text not null check (reason in ('autosnapshot','manual','before_restore',
                                                'before_ai_accept','import')),
  label         text,
  created_at    timestamptz not null default now(),
  unique (document_id, version)
);

-- A project's outline / research shelf. The same note, bookmark or highlight
-- can appear in many projects; nothing is copied.
create table writing.project_item (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references core.app_user,
  project_id      uuid not null references writing.project on delete cascade,
  parent_item_id  uuid references writing.project_item on delete cascade,
  sort_key        text collate "C" not null,   -- fractional index
  role            text not null default 'manuscript'
                  check (role in ('manuscript','research','reference')),
  label           text,                        -- outline label when item is a folder
  document_id     uuid references writing.document,
  bookmark_id     uuid references study.bookmark,
  highlight_id    uuid references study.highlight,
  edition_id      uuid references library.edition,
  check (num_nonnulls(document_id, bookmark_id, highlight_id, edition_id) <= 1)
);
create unique index project_item_doc_uq on writing.project_item (project_id, document_id)
  where document_id is not null;

-- A Citation is a persistent object, not footnote text. The document's
-- ProseMirror content holds {type:"citation", attrs:{citationId}} nodes; the
-- citation owns the anchor. Moving text between documents moves the node,
-- the citation is untouched.
create table writing.citation (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references core.app_user,
  anchor_id              uuid not null references study.anchor,
  kind                   text not null check (kind in ('quotation','paraphrase','reference')),
  quoted_text            text,       -- snapshot of what was inserted (quotation only)
  lead_in                text,       -- 'cf.', 'see'
  comment                text,       -- 'emphasis added', 'translation modified'
  verification           text not null default 'unverified'
                         check (verification in ('unverified','needs_verification','verified')),
  verified_at            timestamptz,
  verified_against_hash  bytea,      -- sha256 of anchored text when verified
  created_at             timestamptz not null default now(),
  check (kind <> 'quotation' or quoted_text is not null),
  check (verification <> 'verified' or (verified_at is not null and verified_against_hash is not null))
);
create index citation_anchor_idx on writing.citation (anchor_id);

-- Derived indexes, rebuilt from document content on every save.
create table writing.document_citation (
  document_id  uuid not null references writing.document on delete cascade,
  citation_id  uuid not null references writing.citation,
  occurrences  smallint not null default 1,
  primary key (document_id, citation_id)
);
create table writing.document_link (
  from_document_id uuid not null references writing.document on delete cascade,
  to_document_id   uuid not null references writing.document,
  to_block_id      text not null default '',   -- '' = whole document
  primary key (from_document_id, to_document_id, to_block_id)
);

-- Tags span layers, so tagging lives after both.
create table study.tagging (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references core.app_user,
  tag_id        uuid not null references study.tag on delete cascade,
  edition_id    uuid references library.edition on delete cascade,
  bookmark_id   uuid references study.bookmark on delete cascade,
  highlight_id  uuid references study.highlight on delete cascade,
  document_id   uuid references writing.document on delete cascade,
  project_id    uuid references writing.project on delete cascade,
  check (num_nonnulls(edition_id, bookmark_id, highlight_id, document_id, project_id) = 1)
);
create unique index tagging_uq on study.tagging (tag_id,
  coalesce(edition_id, bookmark_id, highlight_id, document_id, project_id));

-- -----------------------------------------------------------------------------
-- ai — retrieval and grounded answers
-- -----------------------------------------------------------------------------
create table ai.embedding_model (
  id          smallint generated always as identity primary key,
  provider    text not null,          -- 'voyage','openai','local-bge', …
  model       text not null,
  dimensions  integer not null,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (provider, model, dimensions)
);

-- Retrieval chunks are aligned to passage boundaries, so every hit maps back
-- to exact passages (and therefore to an anchor / citation).
create table ai.library_chunk (
  id                uuid primary key default gen_random_uuid(),
  edition_id        uuid not null,
  start_passage_id  uuid not null,
  end_passage_id    uuid not null,
  text              text not null,
  content_hash      bytea not null,
  chunker_version   text not null,
  foreign key (edition_id, start_passage_id) references library.passage (edition_id, id) on delete cascade,
  foreign key (edition_id, end_passage_id)   references library.passage (edition_id, id) on delete cascade
);
create table ai.library_chunk_embedding (
  chunk_id   uuid not null references ai.library_chunk on delete cascade,
  model_id   smallint not null references ai.embedding_model,
  embedding  vector not null,          -- dimension per model; indexed per model below
  primary key (chunk_id, model_id)
);
-- One partial HNSW index per active model, e.g. for model 1 at 1024 dims:
--   create index on ai.library_chunk_embedding
--     using hnsw ((embedding::vector(1024)) vector_cosine_ops) where model_id = 1;

create table ai.document_chunk (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references core.app_user,
  document_id   uuid not null references writing.document on delete cascade,
  block_ids     text[] not null,       -- ProseMirror block ids covered
  text          text not null,
  content_hash  bytea not null
);
create table ai.document_chunk_embedding (
  chunk_id   uuid not null references ai.document_chunk on delete cascade,
  model_id   smallint not null references ai.embedding_model,
  embedding  vector not null,
  primary key (chunk_id, model_id)
);

-- AI routing and metering. Providers are tried in priority order: the free
-- tier first, then paid models, but a paid model only while the user's
-- monthly limit has room. Rate-limit state is per provider (the free quota
-- belongs to the whole deployment), spending is per user.
create table ai.provider (
  id                    text primary key,          -- 'groq-free', 'claude-haiku'
  api                   text not null,             -- adapter: 'openai-compatible', 'anthropic'
  model                 text not null,
  priority              smallint not null,         -- lower = tried first
  is_free               boolean not null default false,
  max_request_tokens    integer,                   -- free tier: tokens/minute caps one request
  input_usd_per_mtok    numeric(10,4) not null default 0,
  output_usd_per_mtok   numeric(10,4) not null default 0,
  enabled               boolean not null default true,
  blocked_until         timestamptz                -- set from 429 / rate-limit headers
);

create table ai.budget (
  user_id            uuid primary key references core.app_user,
  monthly_limit_usd  numeric(8,2) not null default 2.00,   -- owner sets per user
  ask_before_paid    boolean not null default false
);

create table ai.usage (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references core.app_user,
  provider_id    text not null references ai.provider,
  model          text not null,
  input_tokens   integer not null,
  output_tokens  integer not null,
  cost_usd       numeric(12,6) not null,
  outcome        text not null check (outcome in ('ok','rate_limited','error')),
  created_at     timestamptz not null default now()
);
create index usage_user_month_idx on ai.usage (user_id, created_at);

create function ai.month_spend(p_user uuid) returns numeric language sql stable as $$
  select coalesce(sum(cost_usd), 0) from ai.usage
   where user_id = p_user and created_at >= date_trunc('month', now())
$$;

-- Pick the provider for one request, or null = "monthly AI limit reached".
create function ai.route(p_user uuid, p_in_tokens int, p_out_tokens int) returns text
language sql stable as $$
  select p.id from ai.provider p
   where p.enabled
     and (p.blocked_until is null or p.blocked_until <= now())
     and (p.max_request_tokens is null or p_in_tokens + p_out_tokens <= p.max_request_tokens)
     and (p.is_free or
          ai.month_spend(p_user)
            + (p_in_tokens * p.input_usd_per_mtok + p_out_tokens * p.output_usd_per_mtok) / 1e6
            <= coalesce((select monthly_limit_usd from ai.budget b where b.user_id = p_user), 0))
   order by p.priority
   limit 1
$$;

create table ai.conversation (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references core.app_user,
  project_id   uuid references writing.project,
  document_id  uuid references writing.document,
  title        text,
  created_at   timestamptz not null default now()
);

create table ai.message (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references ai.conversation on delete cascade,
  role             text not null check (role in ('user','assistant')),
  content          text not null,    -- assistant text with [n] evidence markers
  provider         text,
  model            text,
  retrieval        jsonb,            -- query, filters, retrieved chunk ids + scores
  created_at       timestamptz not null default now()
);

-- Every [n] marker in an assistant message resolves to evidence: a library
-- anchor or a user document block. quote_verified is set by the server after
-- checking that the quoted words occur verbatim in the anchored text.
create table ai.evidence (
  id              uuid primary key default gen_random_uuid(),
  message_id      uuid not null references ai.message on delete cascade,
  marker          smallint not null,
  use_kind        text not null check (use_kind in ('quotation','paraphrase','support')),
  anchor_id       uuid references study.anchor,
  document_id     uuid references writing.document,
  block_id        text,
  quote           text,
  quote_verified  boolean not null default false,
  check (num_nonnulls(anchor_id, document_id) = 1),
  check (use_kind <> 'quotation' or quote is not null),
  unique (message_id, marker)
);

-- -----------------------------------------------------------------------------
-- Offline sync. Every change to a synced user-data row appends to a per-user
-- change log. A device pulls "changes since rev N" and fetches those rows (or
-- learns they were deleted); it pushes its queued offline mutations through
-- the API, keyed by client-generated UUIDs so a retried push is idempotent.
-- Document bodies sync as Yjs updates, so edits made offline on two devices
-- merge instead of overwriting each other.
-- -----------------------------------------------------------------------------
create table core.change_log (
  rev         bigint generated always as identity primary key,
  user_id     uuid not null,
  table_name  text not null,
  row_id      uuid not null,
  op          char(1) not null check (op in ('I','U','D')),
  changed_at  timestamptz not null default now()
);
create index change_log_user_rev_idx on core.change_log (user_id, rev);

create function core.log_change() returns trigger language plpgsql as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
begin
  insert into core.change_log (user_id, table_name, row_id, op)
  values ((r->>'user_id')::uuid, tg_table_schema || '.' || tg_table_name,
          (r->>tg_argv[0])::uuid, left(tg_op, 1));
  return null;
end $$;

do $$
declare t text[];
begin
  foreach t slice 1 in array array[
    ['study','anchor','id'], ['study','highlight','id'], ['study','highlight_style','id'],
    ['study','bookmark','id'], ['study','tag','id'], ['study','tagging','id'],
    ['study','reading_position','edition_id'],
    ['writing','project','id'], ['writing','project_item','id'],
    ['writing','document','id'], ['writing','citation','id']]
  loop
    execute format('create trigger log_change after insert or update or delete on %I.%I
                    for each row execute function core.log_change(%L)', t[1], t[2], t[3]);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Row-level security (defence in depth; the API also scopes every query).
-- The API connects as role "app" and runs  set local app.user_id = '<uuid>'
-- at the start of every transaction.
-- -----------------------------------------------------------------------------
create function core.current_user_id() returns uuid language sql stable
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

do $$
declare t record;
begin
  for t in
    select table_schema, table_name from information_schema.columns
     where column_name = 'user_id'
       and table_schema in ('study','writing','ai')
       and table_name in (select table_name from information_schema.tables
                           where table_type = 'BASE TABLE' and table_schema in ('study','writing','ai'))
  loop
    execute format('alter table %I.%I enable row level security', t.table_schema, t.table_name);
    execute format('create policy owner_only on %I.%I using (user_id = core.current_user_id())
                    with check (user_id = core.current_user_id())', t.table_schema, t.table_name);
  end loop;
end $$;

-- Users can see themselves; only the owner sees and manages everyone.
create function core.current_user_is_owner() returns boolean language sql stable security definer
  set search_path = core, pg_temp
as $$ select exists (select 1 from core.app_user where id = core.current_user_id() and role = 'owner') $$;

alter table core.app_user   enable row level security;
alter table core.invitation enable row level security;
create policy self_or_owner on core.app_user
  using (id = core.current_user_id() or core.current_user_is_owner());
create policy owner_manages on core.invitation using (core.current_user_is_owner());

-- A user can read their own AI limit but only the owner can change it.
drop policy owner_only on ai.budget;
create policy read_own   on ai.budget for select using (user_id = core.current_user_id());
create policy owner_sets on ai.budget using (core.current_user_is_owner());

alter table core.change_log enable row level security;
create policy owner_only on core.change_log using (user_id = core.current_user_id());

alter table library.work    enable row level security;
alter table library.edition enable row level security;
alter table library.passage enable row level security;
create policy visible on library.work
  using (owner_user_id is null or owner_user_id = core.current_user_id());
create policy visible on library.edition
  using (owner_user_id is null or owner_user_id = core.current_user_id());
create policy visible on library.passage
  using (exists (select 1 from library.edition e where e.id = edition_id));  -- inherits edition policy
