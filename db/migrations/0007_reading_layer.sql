-- =============================================================================
-- Migration 0007: the reading layer (milestone 1.4).
--
-- Highlights, bookmarks, tags and reading positions are made on a device,
-- often offline, and reach the server through /api/sync/push. Every record
-- that can change carries the time it last changed (updated_at), and the
-- newer change wins. Records are never hard-deleted by the app; deleted_at
-- marks them, so a delete made offline still reaches the other devices.
--
-- Anchors carry what a device needs to list a highlight or bookmark without
-- the library open: the section to open and the reference as shown when the
-- anchor was made ("John 3:16, BSB"). The reference is a label for people, not
-- a location: the passages and offsets remain the location.
--
-- Highlight styles and tags have ids derived from the user and the style slot
-- or the tag name, so two devices that both create "grace" offline make the
-- same row instead of colliding on the unique name.
-- =============================================================================

alter table study.anchor add column section_id uuid references library.section;
alter table study.anchor add column label text not null default '';

alter table study.reading_position add column section_id uuid references library.section;

alter table study.highlight_style
  add column updated_at timestamptz not null default now(),
  add column deleted_at timestamptz;

alter table study.tag
  add column updated_at timestamptz not null default now(),
  add column deleted_at timestamptz;

alter table study.tagging add column created_at timestamptz not null default now();
-- A tagging names exactly one target; this layer only tags highlights and bookmarks.
create index tagging_highlight_idx on study.tagging (highlight_id) where highlight_id is not null;
create index tagging_bookmark_idx on study.tagging (bookmark_id) where bookmark_id is not null;

create index highlight_user_idx on study.highlight (user_id, updated_at desc);
create index bookmark_user_idx on study.bookmark (user_id, updated_at desc);
