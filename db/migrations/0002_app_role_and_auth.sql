-- =============================================================================
-- Migration 0002: the application's database role, and sign-in.
--
-- Two roles:
--   * the migration owner (whoever runs migrations; owns every object), used
--     only by migrations and admin command-line tools;
--   * rlw_app, used by the API server for every request. It is not a table
--     owner, so row-level security always applies to it, and it gets only the
--     privileges listed here.
--
-- Deployment creates rlw_app with LOGIN and a password before migrations run
-- (deploy/db-init). If it does not exist yet, it is created here without
-- login so that grants can be recorded.
-- =============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'rlw_app') then
    create role rlw_app nologin;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Sign-in: password credentials and server-side sessions.
-- The app role cannot read either table. It goes through the security-definer
-- functions below, so a query bug cannot leak password hashes or other
-- people's sessions.
-- -----------------------------------------------------------------------------
create table core.credential (
  user_id        uuid primary key references core.app_user on delete cascade,
  password_hash  text not null,                 -- argon2id (PHC string)
  updated_at     timestamptz not null default now()
);

create table core.session (
  token_hash    bytea primary key,              -- sha256 of the cookie token; the token itself is never stored
  user_id       uuid not null references core.app_user on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  last_seen_at  timestamptz not null default now(),
  user_agent    text
);
create index session_user_idx on core.session (user_id);

revoke all on core.credential, core.session from public;

-- Look up the password hash for a sign-in attempt (active users only).
create function core.auth_password_hash(p_email text)
returns table (user_id uuid, password_hash text)
language sql stable security definer set search_path = core, pg_temp
as $$
  select u.id, c.password_hash
    from core.app_user u join core.credential c on c.user_id = u.id
   where lower(u.email) = lower(p_email) and u.disabled_at is null
$$;

create function core.session_create(p_user uuid, p_token_hash bytea, p_ttl interval, p_user_agent text)
returns timestamptz
language sql volatile security definer set search_path = core, pg_temp
as $$
  insert into core.session (token_hash, user_id, expires_at, user_agent)
  values (p_token_hash, p_user, now() + p_ttl, left(p_user_agent, 300))
  returning expires_at
$$;

-- Resolve a session cookie to a user, sliding the expiry forward.
-- Returns null for unknown, expired or disabled.
create function core.session_resolve(p_token_hash bytea, p_ttl interval)
returns uuid
language sql volatile security definer set search_path = core, pg_temp
as $$
  update core.session s
     set last_seen_at = now(), expires_at = greatest(s.expires_at, now() + p_ttl)
    from core.app_user u
   where s.token_hash = p_token_hash and s.expires_at > now()
     and u.id = s.user_id and u.disabled_at is null
  returning s.user_id
$$;

create function core.session_delete(p_token_hash bytea)
returns void
language sql volatile security definer set search_path = core, pg_temp
as $$ delete from core.session where token_hash = p_token_hash $$;

create function core.session_purge_expired()
returns integer
language sql volatile security definer set search_path = core, pg_temp
as $$
  with d as (delete from core.session where expires_at <= now() returning 1)
  select count(*)::int from d
$$;

revoke execute on function core.auth_password_hash(text),
                           core.session_create(uuid, bytea, interval, text),
                           core.session_resolve(bytea, interval),
                           core.session_delete(bytea),
                           core.session_purge_expired() from public;
grant execute on function core.auth_password_hash(text),
                          core.session_create(uuid, bytea, interval, text),
                          core.session_resolve(bytea, interval),
                          core.session_delete(bytea),
                          core.session_purge_expired() to rlw_app;

-- -----------------------------------------------------------------------------
-- Privileges for rlw_app (least privilege; RLS decides which rows).
-- -----------------------------------------------------------------------------
grant usage on schema core, library, study, writing, ai to rlw_app;

-- core: read yourself (RLS), change only your display name; append to the
-- sync change log (written by triggers acting as the app role).
grant select on core.app_user to rlw_app;
grant update (display_name) on core.app_user to rlw_app;
grant select, insert on core.change_log to rlw_app;

-- library: read-only for now. Personal uploads (Phase 2) get their own
-- narrowly scoped grants and policies; importing shared texts is an admin task.
grant select on all tables in schema library to rlw_app;

-- study and writing: the user's own data, full access (RLS restricts to own rows).
grant select, insert, update, delete on all tables in schema study, writing to rlw_app;

-- ai: read configuration, record usage and conversations.
grant select on ai.provider, ai.embedding_model, ai.library_chunk, ai.library_chunk_embedding to rlw_app;
grant update (blocked_until) on ai.provider to rlw_app;
grant select, update on ai.budget to rlw_app;                    -- RLS: read own, owner updates
grant select, insert on ai.usage to rlw_app;
grant select, insert, update, delete on ai.conversation, ai.message, ai.evidence,
                                        ai.document_chunk, ai.document_chunk_embedding to rlw_app;

grant usage on all sequences in schema core, library, study, writing, ai to rlw_app;

-- Row-level security for writing tables that have no user_id of their own:
-- access follows the parent document.
alter table writing.document_revision enable row level security;
alter table writing.document_citation enable row level security;
alter table writing.document_link     enable row level security;
create policy via_document on writing.document_revision
  using (exists (select 1 from writing.document d where d.id = document_id));
create policy via_document on writing.document_citation
  using (exists (select 1 from writing.document d where d.id = document_id));
create policy via_document on writing.document_link
  using (exists (select 1 from writing.document d where d.id = from_document_id));

alter table ai.message  enable row level security;
alter table ai.evidence enable row level security;
create policy via_conversation on ai.message
  using (exists (select 1 from ai.conversation c where c.id = conversation_id));
create policy via_message on ai.evidence
  using (exists (select 1 from ai.message m where m.id = message_id));
alter table ai.document_chunk_embedding enable row level security;
create policy via_chunk on ai.document_chunk_embedding
  using (exists (select 1 from ai.document_chunk c where c.id = chunk_id));

-- Library tables that hang off an edition follow the edition's visibility
-- (shared, or owned by the current user), so a private upload's sections,
-- pages, files and chunks are as private as its passages.
do $$
declare t text;
begin
  foreach t in array array['section','page','source_file','edition_package','ingestion_run',
                           'edition_contributor','collection_edition']
  loop
    execute format('alter table library.%I enable row level security', t);
    execute format('create policy via_edition on library.%I
                    using (exists (select 1 from library.edition e where e.id = edition_id))', t);
  end loop;
end $$;

alter table library.passage_revision enable row level security;
create policy via_passage on library.passage_revision
  using (exists (select 1 from library.passage p where p.id = passage_id));

alter table library.collection enable row level security;
create policy visible on library.collection
  using (owner_user_id is null or owner_user_id = core.current_user_id());

alter table ai.library_chunk enable row level security;
create policy via_edition on ai.library_chunk
  using (exists (select 1 from library.edition e where e.id = edition_id));
alter table ai.library_chunk_embedding enable row level security;
create policy via_chunk on ai.library_chunk_embedding
  using (exists (select 1 from ai.library_chunk c where c.id = chunk_id));
