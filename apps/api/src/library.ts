/**
 * Read-only library endpoints for the reader. Row-level security decides
 * which editions a user sees: the shared library plus their own private ones.
 *
 *   GET /api/library/editions
 *   GET /api/library/editions/:id/sections
 *   GET /api/library/editions/:id/sections/:sectionId/passages
 */
import { type Db, sql, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export function registerLibrary(app: FastifyInstance, db: Db, requireUser: Guard) {
  const uid = (req: FastifyRequest) => req.userId as string;

  app.get('/api/library/editions', { preHandler: requireUser }, async (req) =>
    withUser(db, uid(req), async (tx) => ({
      editions: (
        await sql<Record<string, unknown>>`
          select e.id, e.title, e.abbreviation, e.language, e.versification, e.series, e.volume,
                 e.license_status, e.license_name, e.license_url, e.rights_note, e.attribution_text,
                 e.text_locked, e.source_url, e.owner_user_id is not null as private,
                 w.title as work_title, w.kind as work_kind
            from library.edition e join library.work w on w.id = e.work_id
           where e.status = 'ready'
           order by w.kind = 'scripture' desc, e.language = 'en' desc, e.title`.execute(tx)
      ).rows,
    })),
  );

  app.get('/api/library/editions/:id/sections', { preHandler: requireUser }, async (req, reply) => {
    const id = z.uuid().parse((req.params as { id: string }).id);
    return withUser(db, uid(req), async (tx) => {
      const found = await sql`select 1 from library.edition where id = ${id}`.execute(tx);
      if (found.rows.length === 0) return reply.code(404).send({ error: 'not_found' });
      const { rows } = await sql<Record<string, unknown>>`
        select s.id, s.parent_id, s.kind, s.label, s.title, s.canon_ref,
               exists (select 1 from library.passage p where p.section_id = s.id) as has_text
          from library.section s where s.edition_id = ${id} order by s.seq`.execute(tx);
      return { sections: rows };
    });
  });

  app.get(
    '/api/library/editions/:id/sections/:sectionId/passages',
    { preHandler: requireUser },
    async (req, reply) => {
      const params = z.object({ id: z.uuid(), sectionId: z.uuid() }).parse(req.params);
      return withUser(db, uid(req), async (tx) => {
        const section = await sql`select 1 from library.section
                                   where id = ${params.sectionId} and edition_id = ${params.id}`.execute(
          tx,
        );
        if (section.rows.length === 0) return reply.code(404).send({ error: 'not_found' });
        const passages = (
          await sql<Record<string, unknown>>`
            select p.id, p.passage_key, p.kind, p.text, p.markup, p.text_version,
                   p.page_start, p.page_end, p.page_breaks, p.canon_ref
              from library.passage p
             where p.edition_id = ${params.id} and p.section_id = ${params.sectionId}
             order by p.seq`.execute(tx)
        ).rows;
        const pageIdx = new Set<number>();
        for (const p of passages) {
          for (const i of [p.page_start, p.page_end]) if (typeof i === 'number') pageIdx.add(i);
          for (const b of p.page_breaks as { page_index: number }[]) pageIdx.add(b.page_index);
        }
        const pages =
          pageIdx.size === 0
            ? {}
            : Object.fromEntries(
                (
                  await sql<{ page_index: number; page_label: string | null }>`
                    select page_index, page_label from library.page
                     where edition_id = ${params.id} and page_index = any(${[...pageIdx]}::int[])`.execute(
                    tx,
                  )
                ).rows.map((r) => [r.page_index, r.page_label]),
              );
        return { passages, pages };
      });
    },
  );
}
