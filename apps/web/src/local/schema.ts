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
  // 3: downloaded editions, for reading and searching offline (1.5b).
  `create table offline_edition (
     id              text primary key,
     version         text not null,
     latest_version  text,               -- the server's, when newer than ours
     edition         text not null,      -- the edition record as JSON
     bytes           integer not null,
     downloaded_at   text not null
   );
   create table offline_section (
     id          text primary key,
     edition_id  text not null,
     seq         integer not null,
     kind        text not null,
     canon_ref   text,
     data        text not null
   );
   create index offline_section_edition on offline_section (edition_id, seq);
   create table offline_passage (
     id          text primary key,
     edition_id  text not null,
     section_id  text not null,
     seq         integer not null,
     passage_key text not null,
     canon_lo    integer,
     canon_hi    integer,
     data        text not null
   );
   create index offline_passage_section on offline_passage (section_id, seq);
   create index offline_passage_edition on offline_passage (edition_id, seq);
   create table offline_page (
     edition_id  text not null,
     page_index  integer not null,
     label       text,
     primary key (edition_id, page_index)
   );
   -- Folded text (accents and case removed, local/offline.ts), so Greek and
   -- Hebrew are found without their marks.
   create virtual table offline_fts using fts5(
     folded, passage_id unindexed, edition_id unindexed, tokenize = 'unicode61'
   );`,
  // 4: series and other writing projects, and the documents in them (1.5c).
  `create table project (
     id          text primary key,
     title       text not null,
     description text,
     kind        text not null,
     status      text not null,
     updated_at  text not null,
     deleted_at  text
   );
   create table project_item (
     id          text primary key,
     project_id  text not null,
     document_id text not null,
     sort_key    text not null,
     updated_at  text not null,
     deleted_at  text
   );
   create index project_item_project on project_item (project_id, sort_key);
   create index project_item_document on project_item (document_id);
   delete from kv where key = 'pull_cursor';`,
  // 5: citations, and the writer's own sources outside the library (2.1).
  `create table source (
     id              text primary key,
     kind            text not null,
     title           text not null,
     author          text,
     editor          text,
     translator      text,
     container_title text,
     publisher       text,
     place           text,
     issued          text,
     edition         text,
     volume          text,
     issue           text,
     pages           text,
     url             text,
     accessed        text,
     doi             text,
     isbn            text,
     note            text,
     updated_at      text not null,
     deleted_at      text
   );
   create table citation (
     id           text primary key,
     anchor_id    text,
     source_id    text,
     kind         text not null,
     quoted_text  text,
     lead_in      text,
     comment      text,
     locator      text,
     verification text not null default 'unverified',
     created_at   text,
     updated_at   text not null,
     deleted_at   text
   );
   create index citation_source on citation (source_id);
   delete from kv where key = 'pull_cursor';`,
  // 6: when a citation was checked against its source (2.2).
  `alter table citation add column verified_at text;
   delete from kv where key = 'pull_cursor';`,
  // 7: project outlines (2.3): sections, nesting, research entries.
  `create table project_item_new (
     id             text primary key,
     project_id     text not null,
     parent_item_id text,
     role           text not null default 'manuscript',
     label          text,
     document_id    text,
     bookmark_id    text,
     highlight_id   text,
     edition_id     text,
     sort_key       text not null,
     updated_at     text not null,
     deleted_at     text
   );
   insert into project_item_new (id, project_id, document_id, sort_key, updated_at, deleted_at)
     select id, project_id, document_id, sort_key, updated_at, deleted_at from project_item;
   drop table project_item;
   alter table project_item_new rename to project_item;
   create index project_item_project on project_item (project_id, parent_item_id, sort_key);
   create index project_item_document on project_item (document_id);
   delete from kv where key = 'pull_cursor';`,
  // 8: what each document links to and cites, read from its body (2.4).
  //    Filled on first use (Store.ensureRefs) and kept up to date on every save.
  `create table doc_link (
     from_id  text not null,
     to_id    text not null,
     to_block text not null default '',
     primary key (from_id, to_id, to_block)
   );
   create index doc_link_to on doc_link (to_id);
   create table doc_citation (
     document_id text not null,
     citation_id text not null,
     n           integer not null,
     primary key (document_id, citation_id)
   );
   create index doc_citation_citation on doc_citation (citation_id);`,
  // 9: study helps offline (cross-references, lexicons), and each downloaded
  // verse's English (KJV) numbering, for editions that number differently.
  `alter table offline_passage add column kjv_lo integer;
   alter table offline_passage add column kjv_hi integer;
   create table study_pack (
     version        text not null,
     datasets       text not null,      -- [{key, title, attribution_text}] as JSON
     bytes          integer not null,
     downloaded_at  text not null
   );
   create table study_xref (
     from_ord  integer not null,
     to_lo     integer not null,       -- first verse
     to_hi     integer not null,       -- last verse (inclusive)
     votes     integer not null
   );
   create index study_xref_from on study_xref (from_ord);
   create table study_lexicon (
     strong  text primary key,
     data    text not null             -- the entry as JSON
   );`,
];
export const LOCAL_SCHEMA_VERSION = LOCAL_SCHEMA.length;
