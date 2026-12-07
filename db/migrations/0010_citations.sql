-- =============================================================================
-- Migration 0010: citations (milestone 2.1).
--
-- A citation points at exactly one of:
--   * a passage in the library (anchor_id: an exact range in one edition), or
--   * a source outside the library (source_id): a book, article, web page,
--     sermon or anything else the writer read elsewhere, described by its
--     bibliographic details, with a locator ("p. 34", "ch. 3").
--
-- Both are made on a device, often offline, and reach the server through
-- /api/sync/push like the reading layer: the newer change wins and deletes are
-- marks (deleted_at). What a citation points at never changes once made: a
-- citation is never quietly moved to another edition or source.
--
-- writing.source holds only what the writer typed about their own reading.
-- It is private to them, like their notes.
-- =============================================================================

create table writing.source (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references core.app_user,
  kind             text not null check (kind in
                     ('book','chapter','article','web','sermon','lecture','thesis','other')),
  title            text not null check (length(title) between 1 and 500),
  author           text,         -- as printed: "John R. W. Stott; Alister McGrath"
  editor           text,
  translator       text,
  container_title  text,         -- the book a chapter is in, the journal, the website
  publisher        text,
  place            text,
  issued           text,         -- as known: "1986", "1986-03", "March 1986"
  edition          text,         -- "2nd ed."
  volume           text,
  issue            text,
  pages            text,         -- a chapter's or article's page range
  url              text,
  accessed         date,
  doi              text,
  isbn             text,
  note             text,         -- the writer's own note: where they read it, a call number
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);
create index source_user_idx on writing.source (user_id, updated_at desc);

alter table writing.source enable row level security;
create policy owner_only on writing.source using (user_id = core.current_user_id())
  with check (user_id = core.current_user_id());
grant select, insert, update, delete on writing.source to rlw_app;
create trigger log_change after insert or update or delete on writing.source
  for each row execute function core.log_change('id');

alter table writing.citation
  alter column anchor_id drop not null,
  add column source_id  uuid references writing.source,
  add column locator    text,        -- for a source: "p. 34", "pp. 12–15", "ch. 3"
  add column updated_at timestamptz not null default now(),
  add column deleted_at timestamptz,
  add constraint citation_one_target check (num_nonnulls(anchor_id, source_id) = 1);
create index citation_source_idx on writing.citation (source_id) where source_id is not null;
create index citation_user_idx on writing.citation (user_id, updated_at desc);
