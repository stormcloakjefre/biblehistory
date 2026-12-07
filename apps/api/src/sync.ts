/**
 * Offline sync (architecture §2.5).
 *
 *   GET  /api/sync/pull?cursor=C   changed rows since cursor C (transaction-id windows, migration 0003)
 *   POST /api/sync/push            queued offline mutations; last writer wins per record
 *                                  (documents here, the reading layer in study-sync.ts)
 *   POST /api/docs/:id/sync        exchange Yjs updates for one document body (CRDT merge)
 *
 * Every query runs through withUser, so row-level security scopes it to the
 * signed-in user whatever the request says.
 */
import {
  fromBase64,
  hasUnseenEdits,
  proseMirrorText,
  toBase64,
  ydocToProseMirror,
} from '@rlw/core';
import { type Db, sql, type Tx, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as Y from 'yjs';
import { z } from 'zod';
import { autosnapshot } from './revisions.ts';
import { applyStudyMutation, StudyMutation, type StudyResult } from './study-sync.ts';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/**
 * Tables a device receives in a pull: the key column, and heavy or derived
 * columns left out (document bodies travel as Yjs updates, not as rows).
 */
export const PULL_TABLES: Record<string, { key: string; omit: string[] }> = {
  'writing.document': { key: 'id', omit: ['ydoc', 'content', 'content_text', 'tsv'] },
  'writing.project': { key: 'id', omit: [] },
  'writing.project_item': { key: 'id', omit: [] },
  'writing.citation': { key: 'id', omit: ['verified_against_hash'] },
  'writing.source': { key: 'id', omit: [] },
  'study.anchor': { key: 'id', omit: [] },
  'study.highlight': { key: 'id', omit: [] },
  'study.highlight_style': { key: 'id', omit: [] },
  'study.bookmark': { key: 'id', omit: [] },
  'study.tag': { key: 'id', omit: [] },
  'study.tagging': { key: 'id', omit: [] },
  'study.reading_position': { key: 'edition_id', omit: [] },
};

/** Most change-log entries returned by one pull; the device pulls again while `more`. */
export const PULL_PAGE = 5000;

const Cursor = z
  .string()
  .regex(/^\d{1,20}$/)
  .default('0');

const DOCUMENT_KINDS = [
  'note',
  'sermon',
  'article',
  'blog_post',
  'essay',
  'paper',
  'chapter',
  'manuscript',
  'outline',
  'other',
] as const;
const NOTE_KINDS = [
  'observation',
  'question',
  'argument',
  'interpretation',
  'connection',
  'quotation',
  'idea',
] as const;
const STATUSES = ['idea', 'researching', 'drafting', 'revising', 'complete', 'archived'] as const;

const DocumentRow = z.object({
  id: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS),
  note_kind: z.enum(NOTE_KINDS).nullable().default(null),
  title: z.string().max(500),
  status: z.enum(STATUSES),
  meta_updated_at: z.iso.datetime({ offset: true }),
  deleted_at: z.iso.datetime({ offset: true }).nullable().default(null),
});

const DocumentMutation = z.object({
  table: z.literal('writing.document'),
  op: z.literal('upsert'),
  row: DocumentRow,
});
const Mutation = z.union([DocumentMutation, StudyMutation]);
const PushBody = z.object({ mutations: z.array(z.unknown()).max(500) });

export type PushResult = StudyResult;

const DocSyncBody = z.object({
  /** The device's Yjs state vector, so the reply holds only what it lacks. */
  sv: z.base64(),
  /** The device's edits the server may not have yet. */
  update: z.base64().optional(),
});

export function registerSync(app: FastifyInstance, db: Db, requireUser: Guard) {
  const uid = (req: FastifyRequest) => req.userId as string;

  app.get('/api/sync/pull', { preHandler: requireUser }, async (req) => {
    const cursor = Cursor.parse((req.query as { cursor?: string }).cursor);
    return withUser(db, uid(req), async (tx) => {
      const horizon = (await sql<{ h: string }>`select core.sync_horizon()::text as h`.execute(tx))
        .rows[0]?.h as string;
      let { rows } = await sql<{ table_name: string; row_id: string; txid: string }>`
        select table_name, row_id, txid::text as txid from core.change_log
         where txid >= ${cursor}::xid8 and txid < ${horizon}::xid8
         order by txid limit ${PULL_PAGE + 1}`.execute(tx);

      // Pages end on a transaction boundary, so no transaction is ever split.
      let next = horizon;
      let more = false;
      if (rows.length > PULL_PAGE) {
        const boundary = (rows[PULL_PAGE] as { txid: string }).txid;
        const whole = rows.filter((r) => BigInt(r.txid) < BigInt(boundary));
        if (whole.length > 0) {
          rows = whole;
        } else {
          // One transaction larger than a page: send it whole.
          rows = (
            await sql<{ table_name: string; row_id: string; txid: string }>`
              select table_name, row_id, txid::text as txid from core.change_log
               where txid = ${boundary}::xid8`.execute(tx)
          ).rows;
        }
        next = (BigInt(rows.at(-1)?.txid as string) + 1n).toString();
        more = true;
      }

      const ids = new Map<string, Set<string>>();
      for (const r of rows) {
        if (!(r.table_name in PULL_TABLES)) continue;
        const set = ids.get(r.table_name) ?? new Set<string>();
        ids.set(r.table_name, set);
        set.add(r.row_id);
      }

      const changes: { table: string; id: string; row: Record<string, unknown> | null }[] = [];
      for (const [table, set] of ids) {
        const spec = PULL_TABLES[table] as { key: string; omit: string[] };
        const found = await sql<{ key: string; row: Record<string, unknown> }>`
          select ${sql.ref(`t.${spec.key}`)}::text as key,
                 to_jsonb(t) - ${sql.val(spec.omit)}::text[] as row
            from ${sql.table(table)} t
           where ${sql.ref(`t.${spec.key}`)} = any(${sql.val([...set])}::uuid[])`.execute(tx);
        const byKey = new Map(found.rows.map((f) => [f.key, f.row]));
        for (const id of set) changes.push({ table, id, row: byKey.get(id) ?? null });
      }
      return { cursor: next, more, changes };
    });
  });

  app.post('/api/sync/push', { preHandler: requireUser }, async (req) => {
    const { mutations } = PushBody.parse(req.body);
    const results: PushResult[] = [];
    for (const raw of mutations) {
      const parsed = Mutation.safeParse(raw);
      if (!parsed.success) {
        results.push({ status: 'rejected', error: 'invalid_mutation' });
        continue;
      }
      const m = parsed.data;
      try {
        results.push(
          m.table === 'writing.document'
            ? await applyDocumentUpsert(db, uid(req), m.row)
            : await withUser(db, uid(req), (tx) => applyStudyMutation(tx, uid(req), m)),
        );
      } catch (err) {
        req.log.warn({ err }, 'sync push rejected');
        results.push({ status: 'rejected', error: 'not_permitted' });
      }
    }
    return { results };
  });

  app.post(
    '/api/docs/:id/sync',
    { preHandler: requireUser, bodyLimit: 32 * 1024 * 1024 },
    async (req, reply) => {
      const id = z.uuid().parse((req.params as { id: string }).id);
      const body = DocSyncBody.parse(req.body);
      const result = await withUser(db, uid(req), (tx) => syncDocumentBody(tx, id, body));
      if (result === 'not_found') return reply.code(404).send({ error: 'not_found' });
      if (result === 'invalid_update') return reply.code(400).send({ error: 'invalid_update' });
      return result;
    },
  );
}

/** Last writer wins on metadata; the server clock caps timestamps from the future. */
async function applyDocumentUpsert(
  db: Db,
  userId: string,
  row: z.infer<typeof DocumentRow>,
): Promise<PushResult> {
  return withUser(db, userId, async (tx) => {
    const applied = await sql<{ id: string }>`
      insert into writing.document as d
             (id, user_id, kind, note_kind, title, status, meta_updated_at, deleted_at)
      values (${row.id}, ${userId}, ${row.kind}, ${row.note_kind}, ${row.title}, ${row.status},
              least(${row.meta_updated_at}::timestamptz, now()), ${row.deleted_at})
      on conflict (id) do update
         set kind = excluded.kind, note_kind = excluded.note_kind, title = excluded.title,
             status = excluded.status, meta_updated_at = excluded.meta_updated_at,
             deleted_at = excluded.deleted_at, updated_at = now()
       where d.meta_updated_at <= excluded.meta_updated_at
      returning id, (xmax = 0) as inserted`.execute(tx);
    if (applied.rows.length > 0) {
      // Bodies that link to this document may have arrived before it (2.4).
      if ((applied.rows[0] as { inserted?: boolean }).inserted)
        await sql`select writing.reindex_mentions(${row.id})`.execute(tx);
      return { status: 'applied' };
    }
    const current = await sql<{ row: Record<string, unknown> }>`
      select to_jsonb(d) - array['ydoc','content','content_text','tsv'] as row
        from writing.document d where id = ${row.id}`.execute(tx);
    const found = current.rows[0];
    return found
      ? { status: 'stale', row: found.row }
      : { status: 'rejected', error: 'not_permitted' };
  });
}

async function syncDocumentBody(
  tx: Tx,
  id: string,
  body: z.infer<typeof DocSyncBody>,
): Promise<{ update: string; version: number } | 'not_found' | 'invalid_update'> {
  const found = await sql<{
    ydoc: Buffer | null;
    version: number;
    content: unknown;
    content_text: string;
  }>`select ydoc, version, content, content_text from writing.document
      where id = ${id} for update`.execute(tx);
  const row = found.rows[0];
  if (!row) return 'not_found';

  const doc = new Y.Doc();
  let clientSv: Uint8Array;
  try {
    if (row.ydoc) Y.applyUpdate(doc, row.ydoc);
    clientSv = fromBase64(body.sv);
    Y.decodeStateVector(clientSv);
  } catch {
    return 'invalid_update';
  }

  let version = row.version;
  if (body.update) {
    // A snapshot, not the state vector: an edit that only deletes text leaves
    // the state vector as it was.
    const before = Y.snapshot(doc);
    const concurrent = row.ydoc !== null && hasUnseenEdits(doc, clientSv);
    try {
      Y.applyUpdate(doc, fromBase64(body.update));
    } catch {
      return 'invalid_update';
    }
    if (!Y.equalSnapshots(before, Y.snapshot(doc))) {
      if (concurrent) {
        // The device edited without seeing the latest text: keep a way back.
        await sql`insert into writing.document_revision
                    (document_id, version, content, content_text, reason, ydoc)
                  values (${id}, ${row.version}, ${JSON.stringify(row.content)}::jsonb,
                          ${row.content_text}, 'before_merge', ${row.ydoc})
                  on conflict (document_id, version) do nothing`.execute(tx);
      } else {
        // Every so often, keep the text as it was before this change (revisions.ts).
        await autosnapshot(tx, id);
      }
      const content = ydocToProseMirror(doc);
      const updated = await sql<{ version: number }>`
        update writing.document
           set ydoc = ${Buffer.from(Y.encodeStateAsUpdate(doc))},
               content = ${JSON.stringify(content)}::jsonb,
               content_text = ${proseMirrorText(content)},
               version = version + 1, updated_at = now()
         where id = ${id}
        returning version`.execute(tx);
      version = updated.rows[0]?.version ?? version;
      // What this document links to and cites, read from the body (2.4).
      await sql`select writing.rebuild_document_index(${id})`.execute(tx);
    }
  }
  return { update: toBase64(Y.encodeStateAsUpdate(doc, clientSv)), version };
}
