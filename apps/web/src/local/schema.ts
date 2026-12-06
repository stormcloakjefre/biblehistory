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
];
export const LOCAL_SCHEMA_VERSION = LOCAL_SCHEMA.length;
