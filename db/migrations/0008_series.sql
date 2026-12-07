-- =============================================================================
-- Migration 0008: series and other writing projects (milestone 1.5c).
--
-- A project (a sermon series, a book, a study) and the documents in it are
-- made on a device, often offline, and reach the server through
-- /api/sync/push like the reading layer (0007): the newer change wins, and
-- deletes are marks (deleted_at) so they reach the other devices.
--
-- A document's place in a project has an id derived from the account, the
-- project and the document, so two devices that both add a sermon to a series
-- offline make the same row rather than colliding on project_item_doc_uq.
-- =============================================================================

alter table writing.project add column deleted_at timestamptz;

alter table writing.project_item
  add column updated_at timestamptz not null default now(),
  add column deleted_at timestamptz;

create index project_user_idx on writing.project (user_id, updated_at desc);
create index project_item_document_idx on writing.project_item (document_id)
  where document_id is not null;
