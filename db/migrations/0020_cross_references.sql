-- =============================================================================
-- Migration 0020: cross-references, for the Passage Guide.
--
-- A cross-reference says "this verse is related to that passage". They come
-- from a dataset (OpenBible.info's, which builds on the Treasury of Scripture
-- Knowledge and readers' votes), not from any one edition's text, so they are
-- stored as canonical ordinals (library.bible_ord) and apply to every Bible.
-- =============================================================================

-- A reference dataset: not a text to read, but data the library uses.
-- It carries the same rights record an edition does.
create table library.dataset (
  key               text primary key,          -- 'openbible-crossrefs'
  title             text not null,
  source_url        text not null,
  license_name      text not null,
  license_url       text,
  rights_basis      text not null,
  attribution_text  text not null,
  share_alike       boolean not null default false,
  sha256            bytea not null,            -- of the original file, kept in storage
  storage_key       text not null,
  byte_size         bigint not null,
  terms_sha256      bytea not null,            -- the source's own terms page, as it read at import
  terms_storage_key text not null,
  imported_at       timestamptz not null default now()
);
grant select on library.dataset to rlw_app;

create table library.cross_reference (
  dataset    text not null references library.dataset on delete cascade,
  from_ord   integer not null,                -- one verse
  to_range   int4range not null,              -- a verse or a run of verses
  votes      integer not null default 0,      -- how strongly readers agree it is related
  primary key (dataset, from_ord, to_range)
);
create index cross_reference_from_idx on library.cross_reference (from_ord, votes desc);
grant select on library.cross_reference to rlw_app;
