-- =============================================================================
-- Migration 0006: sources elsewhere (milestone 1.3).
--
-- Works the library points to but does not hold: in copyright, or not yet
-- verified as public domain. Only metadata and a link to a legitimate source
-- are stored, never the text. "Freely readable online" is not permission to
-- copy, so a work moves into the library (an edition) only once its exact
-- edition is confirmed public domain or licensed.
-- =============================================================================

create table library.external_resource (
  id              uuid primary key default gen_random_uuid(),
  owner_user_id   uuid references core.app_user,   -- null = shared list
  catalogue_key   text not null,
  collection      text,                            -- 'Pentecostal and charismatic'
  author          text not null,
  tradition       text,
  themes          text,
  works           text,                            -- suggested titles, free text
  rights_status   text not null check (rights_status in
                    ('in_copyright', 'unverified', 'public_domain_candidate')),
  rights_note     text,
  provider        text,
  url             text,
  priority        text check (priority in ('HIGH', 'MEDIUM', 'LOW')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index external_resource_key_uq
  on library.external_resource (catalogue_key, owner_user_id) nulls not distinct;

alter table library.external_resource enable row level security;
create policy visible on library.external_resource
  using (owner_user_id is null or owner_user_id = core.current_user_id());
grant select on library.external_resource to rlw_app;
