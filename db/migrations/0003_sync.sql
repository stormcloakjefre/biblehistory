-- =============================================================================
-- Migration 0003: offline sync (milestone 1.0b).
--
-- 1. Pull windows by transaction id, not by rev.
--    "Give me rows with rev > N" can miss a change: rev numbers are assigned
--    when a row is written, but a transaction that took rev 41 may commit
--    after one that took rev 42, and a device that already moved its cursor
--    past 42 never sees 41. Instead every change records the id of the
--    transaction that wrote it, and a pull returns the changes of
--    transactions with ids in [cursor, horizon), where horizon is the oldest
--    transaction still running (pg_snapshot_xmin). Every transaction below the
--    horizon has finished, so a window never closes over work still in flight;
--    the next pull starts where this one ended.
--
-- 2. Metadata last-writer-wins uses its own timestamp. A document's
--    updated_at moves whenever its body syncs. If that same column decided
--    title/status conflicts, a title changed offline at 10:00 would lose to a
--    body edit synced at 10:30 from another device, though nobody else
--    touched the title. meta_updated_at moves only when metadata changes.
--
-- 3. Snapshots before merging concurrent edits. When a device sends body
--    edits made without having seen the server's latest changes (typically
--    after a long offline stretch), the server first stores a revision of the
--    current text (reason 'before_merge'), so a surprising merge can be undone.
-- =============================================================================

alter table core.change_log add column txid xid8 not null default pg_current_xact_id();
create index change_log_user_txid_idx on core.change_log (user_id, txid);

-- The oldest transaction id still in progress: every change below it is final.
create function core.sync_horizon() returns xid8
language sql volatile
as $$ select pg_snapshot_xmin(pg_current_snapshot()) $$;
grant execute on function core.sync_horizon() to rlw_app;

alter table writing.document add column meta_updated_at timestamptz not null default now();
update writing.document set meta_updated_at = updated_at;

alter table writing.document_revision add column ydoc bytea;
alter table writing.document_revision drop constraint document_revision_reason_check;
alter table writing.document_revision add constraint document_revision_reason_check
  check (reason in ('autosnapshot','manual','before_restore','before_ai_accept','import',
                    'before_merge'));
