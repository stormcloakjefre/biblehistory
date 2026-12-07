import { documentRefs, type PMNode, proseMirrorText, ydocToProseMirror } from '@rlw/core';
import * as Y from 'yjs';
import type { LocalDb } from './db.ts';
import { OfflineLibrary } from './offline.ts';
import { StudyStore } from './study.ts';

export const DOCUMENT_KINDS = ['note', 'sermon', 'article', 'essay', 'outline', 'other'] as const;
export const STATUSES = [
  'idea',
  'researching',
  'drafting',
  'revising',
  'complete',
  'archived',
] as const;
export type DocumentKind =
  | (typeof DOCUMENT_KINDS)[number]
  | 'blog_post'
  | 'paper'
  | 'chapter'
  | 'manuscript';
export type Status = (typeof STATUSES)[number];

export interface DocumentMeta {
  id: string;
  kind: DocumentKind;
  note_kind: string | null;
  title: string;
  status: Status;
  meta_updated_at: string;
  updated_at: string;
  created_at: string;
  deleted_at: string | null;
}
export interface DocumentSummary extends DocumentMeta {
  body_text: string;
  body_dirty: number;
}

/** The metadata the server accepts for a document (apps/api/src/sync.ts). */
export type DocumentMutation = Pick<
  DocumentMeta,
  'id' | 'kind' | 'note_kind' | 'title' | 'status' | 'meta_updated_at' | 'deleted_at'
>;
/**
 * A queued change. Documents queue their metadata row (the original format);
 * the reading layer queues { op, row } (local/study.ts).
 */
export type OutboxEntry =
  | { seq: number; tbl: 'writing.document'; row_id: string; payload: DocumentMutation }
  | {
      seq: number;
      tbl: `study.${string}` | Exclude<import('./study.ts').StudyTable, `study.${string}`>;
      row_id: string;
      payload: { op: 'insert' | 'upsert' | 'delete'; row: Record<string, unknown> };
    };

/** Origin tag for Yjs updates that came from the server, so they are not echoed back as edits. */
export const REMOTE = Symbol('remote');

const META_COLUMNS =
  'id, kind, note_kind, title, status, meta_updated_at, updated_at, created_at, deleted_at';
const now = () => new Date().toISOString();

/**
 * Everything the app reads and writes goes through here, to the local
 * database. Nothing waits for the network; the sync engine moves changes to
 * and from the server in the background.
 */
export class Store {
  private listeners = new Set<() => void>();
  private live = new Map<
    string,
    { doc: Y.Doc; refs: number; timer?: ReturnType<typeof setTimeout> }
  >();
  /** Called after a local change, so the sync engine can schedule a push. */
  onLocalChange: () => void = () => {};
  /** Highlights, bookmarks, tags and reading positions. */
  readonly study: StudyStore;
  /** Editions downloaded for reading offline. */
  readonly offline: OfflineLibrary;

  constructor(
    readonly db: LocalDb,
    userId: string,
  ) {
    this.study = new StudyStore(this, userId);
    this.offline = new OfflineLibrary(db);
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- reading
  /** Words in each document (as last saved on this device). */
  async wordCounts(): Promise<Map<string, number>> {
    const rows = await this.db.query<{ id: string; words: number }>(
      `select id, case when length(trim(t)) = 0 then 0
                       else length(t) - length(replace(t, ' ', '')) + 1 end as words
         from (select id, trim(replace(replace(replace(body_text, char(10), ' '), char(9), ' '),
                                       '  ', ' ')) as t
                 from document where deleted_at is null)`,
    );
    return new Map(rows.map((r) => [r.id, r.words]));
  }

  listDocuments(): Promise<DocumentSummary[]> {
    return this.db.query<DocumentSummary>(
      `select ${META_COLUMNS}, substr(body_text, 1, 200) as body_text, body_dirty
         from document where deleted_at is null order by updated_at desc`,
    );
  }

  async getDocument(id: string): Promise<DocumentMeta | undefined> {
    return (
      await this.db.query<DocumentMeta>(`select ${META_COLUMNS} from document where id = ?`, [id])
    )[0];
  }

  /** Changes made on this device that the server has not confirmed yet. */
  async pendingCount(): Promise<number> {
    const [r] = await this.db.query<{ n: number }>(
      `select (select count(distinct row_id) from outbox)
            + (select count(*) from document where body_dirty > 0) as n`,
    );
    return r?.n ?? 0;
  }

  // ---------------------------------------------------------------- writing
  async createDocument(kind: DocumentKind = 'note'): Promise<string> {
    const id = crypto.randomUUID();
    const t = now();
    const meta: DocumentMeta = {
      id,
      kind,
      note_kind: null,
      title: '',
      status: 'idea',
      meta_updated_at: t,
      updated_at: t,
      created_at: t,
      deleted_at: null,
    };
    await this.db.batch([
      {
        sql: `insert into document (${META_COLUMNS}) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [id, kind, null, '', 'idea', t, t, t, null],
      },
      this.outboxStatement(meta),
    ]);
    this.changed();
    return id;
  }

  async updateMeta(
    id: string,
    patch: Partial<Pick<DocumentMeta, 'title' | 'kind' | 'note_kind' | 'status' | 'deleted_at'>>,
  ) {
    const current = await this.getDocument(id);
    if (!current) return;
    const t = now();
    const next: DocumentMeta = { ...current, ...patch, meta_updated_at: t, updated_at: t };
    if (next.kind !== 'note') next.note_kind = null;
    await this.db.batch([
      { sql: 'delete from outbox where tbl = ? and row_id = ?', params: ['writing.document', id] },
      {
        sql: `update document set kind = ?, note_kind = ?, title = ?, status = ?, deleted_at = ?,
                     meta_updated_at = ?, updated_at = ? where id = ?`,
        params: [next.kind, next.note_kind, next.title, next.status, next.deleted_at, t, t, id],
      },
      this.outboxStatement(next),
    ]);
    this.changed();
  }

  private outboxStatement(m: DocumentMeta) {
    const payload: DocumentMutation = {
      id: m.id,
      kind: m.kind,
      note_kind: m.note_kind,
      title: m.title,
      status: m.status,
      meta_updated_at: m.meta_updated_at,
      deleted_at: m.deleted_at,
    };
    return {
      sql: 'insert into outbox (tbl, row_id, payload, created_at) values (?, ?, ?, ?)',
      params: ['writing.document', m.id, JSON.stringify(payload), now()],
    };
  }

  private changed() {
    this.emit();
    this.onLocalChange();
  }
  /** A local change was saved: redraw, and let the sync engine schedule a push. */
  localChange() {
    this.changed();
  }

  // ---------------------------------------------------------------- bodies
  /** The live Yjs document for an open editor. Edits are saved locally as they happen. */
  async openBody(id: string): Promise<Y.Doc> {
    const existing = this.live.get(id);
    if (existing) {
      existing.refs++;
      return existing.doc;
    }
    const doc = new Y.Doc();
    const state = await this.storedBody(id);
    if (state) Y.applyUpdate(doc, state, REMOTE);
    const entry: { doc: Y.Doc; refs: number; timer?: ReturnType<typeof setTimeout> } = {
      doc,
      refs: 1,
    };
    // A second open may have raced this one.
    const raced = this.live.get(id);
    if (raced) {
      raced.refs++;
      return raced.doc;
    }
    this.live.set(id, entry);
    doc.on('update', (_u: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => void this.persistBody(id, doc, true), 300);
    });
    return doc;
  }

  async closeBody(id: string) {
    const entry = this.live.get(id);
    if (!entry || --entry.refs > 0) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      await this.persistBody(id, entry.doc, true);
    }
    this.live.delete(id);
    entry.doc.destroy();
  }

  /** Saves any edits still waiting for the save timer (e.g. before the page is hidden). */
  async flushBodies() {
    for (const [id, entry] of this.live) {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = undefined;
        await this.persistBody(id, entry.doc, true);
      }
    }
  }

  /** A document's body as ProseMirror JSON (the open editor's copy if there is one). */
  async bodyJson(id: string) {
    const live = this.live.get(id);
    if (live) return ydocToProseMirror(live.doc);
    const doc = new Y.Doc();
    try {
      const state = await this.storedBody(id);
      if (state) Y.applyUpdate(doc, state, REMOTE);
      return ydocToProseMirror(doc);
    } finally {
      doc.destroy();
    }
  }

  private async storedBody(id: string): Promise<Uint8Array | null> {
    const [r] = await this.db.query<{ body: Uint8Array | null }>(
      'select body from document where id = ?',
      [id],
    );
    return r?.body ?? null;
  }

  private async persistBody(id: string, doc: Y.Doc, localEdit: boolean) {
    const entry = this.live.get(id);
    if (entry && localEdit) entry.timer = undefined;
    const json = ydocToProseMirror(doc);
    const text = proseMirrorText(json);
    await this.indexRefs(id, json);
    await this.db.query(
      `update document set body = ?, body_text = ?,
              body_dirty = body_dirty + ?, updated_at = case when ? then ? else updated_at end
        where id = ?`,
      [Y.encodeStateAsUpdate(doc), text, localEdit ? 1 : 0, localEdit ? 1 : 0, now(), id],
    );
    if (localEdit) this.changed();
    else this.emit();
  }

  // ------------------------------------------------- used by the sync engine
  async outbox(limit = 200): Promise<OutboxEntry[]> {
    const rows = await this.db.query<{
      seq: number;
      tbl: string;
      row_id: string;
      payload: string;
    }>(
      // Records go to the server before the records that refer to them (a
      // tag before its taggings, an anchor before its highlight), whatever
      // order the edits were made in: editing a record re-queues it last.
      `select seq, tbl, row_id, payload from outbox
        order by case tbl
                   when 'study.anchor' then 1
                   when 'writing.project' then 1
                   when 'writing.source' then 1
                   when 'writing.citation' then 3
                   when 'study.highlight_style' then 2
                   when 'study.tag' then 2
                   when 'study.highlight' then 3
                   when 'study.bookmark' then 3
                   when 'study.tagging' then 4
                   when 'writing.project_item' then 4
                   else 0
                 end, seq
        limit ?`,
      [limit],
    );
    return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }) as OutboxEntry);
  }

  async removeOutbox(seqs: number[]) {
    if (seqs.length === 0) return;
    await this.db.query(`delete from outbox where seq in (${seqs.map(() => '?').join(',')})`, seqs);
  }

  /** A record from the server. Local edits still waiting to be sent win until the server decides. */
  async applyServerDocument(row: DocumentMeta & { version: number }) {
    const [pending] = await this.db.query<{ n: number }>(
      'select count(*) as n from outbox where tbl = ? and row_id = ?',
      ['writing.document', row.id],
    );
    const keepLocalMeta = (pending?.n ?? 0) > 0;
    await this.db.query(
      `insert into document (${META_COLUMNS}, body_stale, server_version)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)
       on conflict (id) do update set
         kind = case when ? then kind else excluded.kind end,
         note_kind = case when ? then note_kind else excluded.note_kind end,
         title = case when ? then title else excluded.title end,
         status = case when ? then status else excluded.status end,
         deleted_at = case when ? then deleted_at else excluded.deleted_at end,
         meta_updated_at = case when ? then meta_updated_at else excluded.meta_updated_at end,
         updated_at = max(updated_at, excluded.updated_at),
         body_stale = case when server_version < ? then 1 else body_stale end`,
      [
        row.id,
        row.kind,
        row.note_kind,
        row.title,
        row.status,
        row.meta_updated_at,
        row.updated_at,
        row.created_at,
        row.deleted_at,
        ...Array<number>(6).fill(keepLocalMeta ? 1 : 0),
        row.version,
      ],
    );
  }

  /** The server's copy won a metadata conflict: take it, unless a newer local edit is queued. */
  async acceptServerMeta(row: DocumentMeta & { version: number }, sentSeq: number) {
    const [newer] = await this.db.query<{ n: number }>(
      'select count(*) as n from outbox where tbl = ? and row_id = ? and seq > ?',
      ['writing.document', row.id, sentSeq],
    );
    if ((newer?.n ?? 0) > 0) return;
    await this.db.query(
      `update document set kind = ?, note_kind = ?, title = ?, status = ?, deleted_at = ?,
              meta_updated_at = ? where id = ?`,
      [row.kind, row.note_kind, row.title, row.status, row.deleted_at, row.meta_updated_at, row.id],
    );
  }

  async removeDocument(id: string) {
    await this.db.batch([
      { sql: 'delete from outbox where tbl = ? and row_id = ?', params: ['writing.document', id] },
      { sql: 'delete from document where id = ?', params: [id] },
    ]);
  }

  /** Bodies with edits to send or to fetch. */
  async bodiesToSync(): Promise<{ id: string; dirty: number }[]> {
    return this.db.query<{ id: string; dirty: number }>(
      'select id, body_dirty as dirty from document where body_dirty > 0 or body_stale = 1',
    );
  }

  /** The body to send: the open editor's copy if there is one (it may hold unsaved keystrokes). */
  async bodyForSync(id: string): Promise<Y.Doc> {
    const live = this.live.get(id);
    if (live) return live.doc;
    const doc = new Y.Doc();
    const state = await this.storedBody(id);
    if (state) Y.applyUpdate(doc, state, REMOTE);
    return doc;
  }

  /**
   * Record a completed body sync: merge what the server sent, and clear the
   * dirty mark only if no new local edits arrived while the request was out.
   */
  async bodySynced(
    id: string,
    doc: Y.Doc,
    serverUpdate: Uint8Array,
    sentDirty: number,
    version: number,
  ) {
    Y.applyUpdate(doc, serverUpdate, REMOTE);
    const json = ydocToProseMirror(doc);
    const text = proseMirrorText(json);
    await this.indexRefs(id, json);
    await this.db.query(
      `update document set body = ?, body_text = ?, body_stale = 0, server_version = max(server_version, ?),
              body_dirty = case when body_dirty = ? then 0 else body_dirty end
        where id = ?`,
      [Y.encodeStateAsUpdate(doc), text, version, sentDirty, id],
    );
    if (!this.live.has(id)) doc.destroy();
    this.emit();
  }

  // ------------------------------------------------ links and backlinks (2.4)
  /** Record what a body links to and cites (doc_link, doc_citation). */
  private async indexRefs(id: string, json: PMNode) {
    const { links, citations } = documentRefs(json);
    await this.db.query('delete from doc_link where from_id = ?', [id]);
    await this.db.query('delete from doc_citation where document_id = ?', [id]);
    for (const l of links)
      await this.db.query(
        'insert or ignore into doc_link (from_id, to_id, to_block) values (?, ?, ?)',
        [id, l.documentId, l.blockId],
      );
    for (const [c, n] of citations)
      await this.db.query(
        'insert or ignore into doc_citation (document_id, citation_id, n) values (?, ?, ?)',
        [id, c, n],
      );
  }

  private refsReady?: Promise<void>;
  /** Index every stored body once (documents saved before the index existed). */
  ensureRefs(): Promise<void> {
    this.refsReady ??= (async () => {
      if ((await this.getKv('refs_indexed')) === '1') return;
      const ids = await this.db.query<{ id: string }>('select id from document');
      for (const { id } of ids) await this.indexRefs(id, await this.bodyJson(id));
      await this.setKv('refs_indexed', '1');
    })();
    return this.refsReady;
  }

  /** Documents that link to this one ("linked from…"), with the block each points at. */
  async backlinks(id: string): Promise<{ id: string; title: string; to_block: string }[]> {
    await this.ensureRefs();
    return this.db.query(
      `select d.id, d.title, l.to_block from doc_link l join document d on d.id = l.from_id
        where l.to_id = ? and d.deleted_at is null and d.id <> ?
        order by lower(d.title), l.to_block`,
      [id, id],
    );
  }

  /** Documents that use these citations ("cited in…"): citation id → documents. */
  async citedIn(citationIds: string[]): Promise<Map<string, { id: string; title: string }[]>> {
    await this.ensureRefs();
    const out = new Map<string, { id: string; title: string }[]>();
    if (!citationIds.length) return out;
    const rows = await this.db.query<{ citation_id: string; id: string; title: string }>(
      `select x.citation_id, d.id, d.title from doc_citation x join document d on d.id = x.document_id
        where x.citation_id in (${citationIds.map(() => '?').join(',')}) and d.deleted_at is null
        order by lower(d.title)`,
      citationIds,
    );
    for (const r of rows) {
      const list = out.get(r.citation_id) ?? [];
      list.push({ id: r.id, title: r.title });
      out.set(r.citation_id, list);
    }
    return out;
  }

  /** For each source outside the library, the documents that cite it ("cited in…"). */
  async sourceUse(): Promise<Map<string, string[]>> {
    await this.ensureRefs();
    const rows = await this.db.query<{ source_id: string; title: string }>(
      `select distinct c.source_id, d.title
         from citation c join doc_citation x on x.citation_id = c.id
         join document d on d.id = x.document_id
        where c.source_id is not null and c.deleted_at is null and d.deleted_at is null
        order by lower(d.title)`,
    );
    const out = new Map<string, string[]>();
    for (const r of rows)
      out.set(r.source_id, [...(out.get(r.source_id) ?? []), r.title || 'Untitled']);
    return out;
  }

  async getKv(key: string): Promise<string | undefined> {
    return (await this.db.query<{ value: string }>('select value from kv where key = ?', [key]))[0]
      ?.value;
  }
  async setKv(key: string, value: string) {
    await this.db.query(
      'insert into kv (key, value) values (?, ?) on conflict (key) do update set value = excluded.value',
      [key, value],
    );
  }
}
