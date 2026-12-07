/**
 * The device's own database. It mirrors the server's records the device has
 * pulled, plus what is waiting to be sent. Bump LOCAL_SCHEMA_VERSION and add
 * a step to apply a change; old steps stay as they are.
 */
export const LOCAL_SCHEMA: string[] = [
  // 1
  `create table document (
     id               text primary key,
     kind             text not null,
     note_kind        text,
     title            text not null default '',
     status           text not null default 'idea',
     meta_updated_at  text not null,
     updated_at       text not null,
     created_at       text not null,
     deleted_at       text,
     body             blob,               -- Yjs state of the body
     body_text        text not null default '',
     body_dirty       integer not null default 0,   -- local body edits not yet on the server
     body_stale       integer not null default 0,   -- server has body edits this device lacks
     server_version   integer not null default 0
   );
   create index document_updated on document (updated_at desc);
   create table outbox (
     seq         integer primary key autoincrement,
     tbl         text not null,
     row_id      text not null,
     payload     text not null,
     created_at  text not null
   );
   create index outbox_row on outbox (tbl, row_id);
   create table kv (key text primary key, value text not null);`,
  // 2: the reading layer (1.4). The pull cursor is reset so this device
  // fetches any highlights and bookmarks already on the server.
  `create table anchor (
     id                 text primary key,
     edition_id         text not null,
     section_id         text,
     start_passage_id   text not null,
     start_offset       integer not null,
     end_passage_id     text not null,
     end_offset         integer not null,
     exact              text not null,
     prefix             text not null default '',
     suffix             text not null default '',
     start_text_version integer not null,
     end_text_version   integer not null,
     label              text not null default '',
     status             text not null default 'ok',
     created_at         text not null
   );
   create index anchor_edition on anchor (edition_id);
   create table highlight_style (
     id         text primary key,
     name       text not null,
     color      text not null,
     meaning    text,
     sort_key   text not null default 'm',
     updated_at text not null,
     deleted_at text
   );
   create table highlight (
     id         text primary key,
     anchor_id  text not null,
     style_id   text,
     comment    text,
     created_at text not null,
     updated_at text not null,
     deleted_at text
   );
   create index highlight_anchor on highlight (anchor_id);
   create table bookmark (
     id         text primary key,
     anchor_id  text not null,
     kind       text not null default 'passage',
     title      text,
     note       text,
     created_at text not null,
     updated_at text not null,
     deleted_at text
   );
   create index bookmark_anchor on bookmark (anchor_id);
   create table tag (
     id         text primary key,
     name       text not null,
     parent_id  text,
     updated_at text not null,
     deleted_at text
   );
   create table tagging (
     id           text primary key,
     tag_id       text not null,
     highlight_id text,
     bookmark_id  text
   );
   create index tagging_tag on tagging (tag_id);
   create table reading_position (
     edition_id   text primary key,
     section_id   text,
     passage_id   text not null,
     char_offset  integer not null default 0,
     device_label text,
     updated_at   text not null
   );
   delete from kv where key = 'pull_cursor';`,
];
export const LOCAL_SCHEMA_VERSION = LOCAL_SCHEMA.length;
