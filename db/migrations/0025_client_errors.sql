-- =============================================================================
-- Migration 0025: errors reported by the app on users' devices.
--
-- Sync and offline problems happen on the device, where nobody sees them.
-- The app reports unexpected errors here (message, stack, page, app version;
-- never document text), and the owner reads them with
-- `node dist/admin.js errors`. Nothing is sent to a third party.
--
-- The app's role cannot read or change the table: it can only add a report,
-- through report_client_error(), which caps each account (or, signed out,
-- each day's anonymous reports) so a loop of errors cannot fill the disk.
-- Reports older than 90 days are dropped as new ones arrive.
-- =============================================================================

create table core.client_error (
  id           bigint generated always as identity primary key,
  user_id      uuid references core.app_user on delete set null,
  reported_at  timestamptz not null default now(),
  kind         text not null check (kind in ('error', 'rejection', 'sync')),
  message      text not null,
  stack        text,
  url          text,
  user_agent   text,
  app_version  text,
  -- The same error reported again the same day only bumps this.
  repeats      integer not null default 1
);
create index client_error_recent_idx on core.client_error (reported_at desc);
create index client_error_user_idx on core.client_error (user_id, reported_at desc);

create function core.report_client_error(
  p_user uuid, p_kind text, p_message text, p_stack text, p_url text,
  p_user_agent text, p_app_version text
) returns void
language plpgsql security definer set search_path = core, pg_temp as $$
declare
  today_count integer;
  msg text := left(p_message, 2000);
begin
  update client_error set repeats = repeats + 1
   where user_id is not distinct from p_user and kind = p_kind and message = msg
     and reported_at > now() - interval '1 day';
  if found then return; end if;
  select count(*) into today_count from client_error
   where user_id is not distinct from p_user and reported_at > now() - interval '1 day';
  if today_count >= 200 then return; end if;
  insert into client_error (user_id, kind, message, stack, url, user_agent, app_version)
  values (p_user, p_kind, msg, left(p_stack, 8000), left(p_url, 500), left(p_user_agent, 300),
          left(p_app_version, 50));
  delete from client_error where reported_at < now() - interval '90 days';
end $$;
revoke execute on function core.report_client_error(uuid, text, text, text, text, text, text)
  from public;
grant execute on function core.report_client_error(uuid, text, text, text, text, text, text)
  to rlw_app;
