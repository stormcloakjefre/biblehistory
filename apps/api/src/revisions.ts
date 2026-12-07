/**
 * Earlier versions of a document body (milestone 1.5).
 *
 *   GET  /api/docs/:id/revisions        the list, newest first
 *   GET  /api/docs/:id/revisions/:rid   one version's content (ProseMirror JSON)
 *   POST /api/docs/:id/revisions        keep the current text as a version:
 *                                       { reason: 'manual', label? } ("Save version")
 *                                       or { reason: 'before_restore' }
 *
 * Restoring happens on the device: it puts the old content into the editor
 * as an ordinary edit, so it merges and syncs like any other change. The
 * server keeps the text as it was just before (before_restore) so a restore
 * can itself be undone.
 *
 * Automatic versions are taken in sync.ts when a body changes, at most one
 * every AUTOSNAPSHOT_MINUTES.
 */
import { type Db, sql, type Tx, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export const AUTOSNAPSHOT_MINUTES = 10;

const SnapshotBody = z.object({
  reason: z.enum(['manual', 'before_restore']),
  label: z.string().trim().max(200).optional(),
});

/** Keep the document's current text as a revision (one per version; a manual save labels it). */
export async function snapshot(
  tx: Tx,
  documentId: string,
  reason: 'manual' | 'before_restore' | 'autosnapshot' | 'before_merge',
  label: string | null = null,
): Promise<void> {
  await sql`
    insert into writing.document_revision (document_id, version, content, content_text, reason, label, ydoc)
    select id, version, content, content_text, ${reason}, ${label}, ydoc
      from writing.document where id = ${documentId}
    on conflict (document_id, version) do update
       set reason = case when excluded.reason = 'manual' then 'manual'
                         else writing.document_revision.reason end,
           label = coalesce(excluded.label, writing.document_revision.label)`.execute(tx);
}

/** An automatic version before a change, unless one was kept in the last few minutes. */
export async function autosnapshot(tx: Tx, documentId: string): Promise<void> {
  const recent = await sql`
    select 1 from writing.document_revision
     where document_id = ${documentId}
       and created_at > now() - make_interval(mins => ${AUTOSNAPSHOT_MINUTES})
     limit 1`.execute(tx);
  if (recent.rows.length > 0) return;
  const empty = await sql`
    select 1 from writing.document where id = ${documentId} and content_text = ''`.execute(tx);
  if (empty.rows.length > 0) return;
  await snapshot(tx, documentId, 'autosnapshot');
}

export function registerRevisions(app: FastifyInstance, db: Db, requireUser: Guard) {
  const uid = (req: FastifyRequest) => req.userId as string;
  const docId = (req: FastifyRequest) => z.uuid().parse((req.params as { id: string }).id);
  /** Row-level security hides other people's documents; this makes "not yours" a 404. */
  const exists = async (tx: Tx, id: string) =>
    (await sql`select 1 from writing.document where id = ${id}`.execute(tx)).rows.length > 0;

  app.get('/api/docs/:id/revisions', { preHandler: requireUser }, async (req, reply) => {
    const id = docId(req);
    return withUser(db, uid(req), async (tx) => {
      if (!(await exists(tx, id))) return reply.code(404).send({ error: 'not_found' });
      const { rows } = await sql<{
        id: string;
        version: number;
        reason: string;
        label: string | null;
        created_at: string;
        words: number;
        preview: string;
      }>`select id, version, reason, label, created_at,
                coalesce(array_length(regexp_split_to_array(trim(content_text), '\\s+'), 1), 0)
                  as words,
                left(content_text, 160) as preview
           from writing.document_revision
          where document_id = ${id}
          order by created_at desc, version desc
          limit 200`.execute(tx);
      return { revisions: rows };
    });
  });

  app.get('/api/docs/:id/revisions/:rid', { preHandler: requireUser }, async (req, reply) => {
    const id = docId(req);
    const rid = z.uuid().parse((req.params as { rid: string }).rid);
    return withUser(db, uid(req), async (tx) => {
      const { rows } = await sql<{ content: unknown; content_text: string }>`
        select r.content, r.content_text from writing.document_revision r
          join writing.document d on d.id = r.document_id
         where r.id = ${rid} and r.document_id = ${id}`.execute(tx);
      const row = rows[0];
      return row ? row : reply.code(404).send({ error: 'not_found' });
    });
  });

  app.post('/api/docs/:id/revisions', { preHandler: requireUser }, async (req, reply) => {
    const id = docId(req);
    const body = SnapshotBody.parse(req.body);
    return withUser(db, uid(req), async (tx) => {
      if (!(await exists(tx, id))) return reply.code(404).send({ error: 'not_found' });
      await snapshot(tx, id, body.reason, body.label || null);
      return { ok: true };
    });
  });
}
