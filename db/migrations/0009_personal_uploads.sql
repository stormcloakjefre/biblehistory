-- =============================================================================
-- Migration 0009: personal uploads (architecture §4.6, Phase 2).
--
-- A signed-in user adds their own books and papers (PDF with a text layer,
-- EPUB, HTML, plain text) to a private shelf. The API writes them as the app
-- role, so the library gets its first write grants, and row-level security
-- decides what may be written:
--
--   * Reading is unchanged: the shared library plus the user's own texts.
--   * Writing is only ever to the user's own private works and editions and
--     what hangs off them. A shared text (owner_user_id null) can never be
--     changed through the API, and an upload can never be made shared: the
--     owner must stay the user (with check), and shared_requires_cleared_rights
--     (0001) stops a personal copy from becoming visible to others.
--
-- Uploads have a storage quota per user (core.app_user.storage_quota_bytes),
-- checked by the database when an original file is recorded.
-- =============================================================================

-- "Exclude from AI": excerpts of this upload are never sent to an AI provider.
alter table library.edition add column exclude_from_ai boolean not null default false;
-- An upload's own description of what it is, shown on the shelf.
alter table library.edition add column uploaded_by_user boolean not null default false;

-- ---------------------------------------------------------------- policies
-- The read policies of 0001/0002 applied to every command. Now that the app
-- role can write, reading and writing get separate policies.
drop policy visible on library.work;
drop policy visible on library.edition;
drop policy visible on library.passage;
create policy visible on library.work for select
  using (owner_user_id is null or owner_user_id = core.current_user_id());
create policy visible on library.edition for select
  using (owner_user_id is null or owner_user_id = core.current_user_id());
create policy visible on library.passage for select
  using (exists (select 1 from library.edition e where e.id = edition_id));

create policy own_upload on library.work for all
  using (owner_user_id = core.current_user_id())
  with check (owner_user_id = core.current_user_id());
create policy own_upload on library.edition for all
  using (owner_user_id = core.current_user_id() and uploaded_by_user)
  with check (owner_user_id = core.current_user_id() and uploaded_by_user);
create policy own_upload on library.passage for all
  using (exists (select 1 from library.edition e where e.id = edition_id
                  and e.owner_user_id = core.current_user_id() and e.uploaded_by_user))
  with check (exists (select 1 from library.edition e where e.id = edition_id
                       and e.owner_user_id = core.current_user_id() and e.uploaded_by_user));

do $$
declare t text;
begin
  foreach t in array array['section','page','source_file','ingestion_run']
  loop
    execute format('drop policy via_edition on library.%I', t);
    execute format('create policy via_edition on library.%I for select
                    using (exists (select 1 from library.edition e where e.id = edition_id))', t);
    execute format('create policy own_upload on library.%I for all
                    using (exists (select 1 from library.edition e where e.id = edition_id
                                    and e.owner_user_id = core.current_user_id() and e.uploaded_by_user))
                    with check (exists (select 1 from library.edition e where e.id = edition_id
                                         and e.owner_user_id = core.current_user_id() and e.uploaded_by_user))', t);
  end loop;
end $$;

-- A passage's revisions are written by its text guard, as the role editing it.
drop policy via_passage on library.passage_revision;
create policy via_passage on library.passage_revision for select
  using (exists (select 1 from library.passage p where p.id = passage_id));
create policy own_upload on library.passage_revision for all
  using (exists (select 1 from library.passage p join library.edition e on e.id = p.edition_id
                  where p.id = passage_id and e.owner_user_id = core.current_user_id()
                    and e.uploaded_by_user))
  with check (exists (select 1 from library.passage p join library.edition e on e.id = p.edition_id
                       where p.id = passage_id and e.owner_user_id = core.current_user_id()
                         and e.uploaded_by_user));

-- ------------------------------------------------------------------ grants
grant insert, update, delete on library.work, library.edition, library.section, library.passage,
  library.page, library.source_file, library.ingestion_run, library.passage_revision to rlw_app;

-- --------------------------------------------------------------- the quota
create function library.upload_quota_guard() returns trigger language plpgsql as $$
declare
  owner uuid;
  used bigint;
  quota bigint;
begin
  select owner_user_id into owner from library.edition where id = new.edition_id;
  if owner is null or new.role <> 'original' then return new; end if;
  select coalesce(sum(f.byte_size), 0) into used
    from library.source_file f join library.edition e on e.id = f.edition_id
   where e.owner_user_id = owner and e.uploaded_by_user and f.role = 'original';
  select storage_quota_bytes into quota from core.app_user where id = owner;
  if used + new.byte_size > quota then
    raise exception 'upload quota exceeded: % of % bytes used', used, quota
      using errcode = 'check_violation', constraint = 'upload_quota';
  end if;
  return new;
end $$;
create trigger upload_quota_guard before insert on library.source_file
  for each row execute function library.upload_quota_guard();
