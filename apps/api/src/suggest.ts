/**
 * Project-aware suggestions (milestone 4.4).
 *
 *   GET /api/ai/suggestions?document_id=   passages related to what is being written
 *
 * The document's title and its latest words, with the titles of the
 * projects it belongs to, are searched by meaning (the local embedding
 * model, so this costs nothing and sends nothing anywhere). Passages the
 * project already cites, and the same passage twice, are left out.
 */
import { type Db, sql, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type Embedder, semanticHits } from './embeddings.ts';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** How much of the end of the document is taken as what is being written now. */
const RECENT_CHARS = 1500;
const MIN_CHARS = 40;

export function registerSuggestions(
  app: FastifyInstance,
  db: Db,
  requireUser: Guard,
  embedder: Embedder | null,
) {
  app.get('/api/ai/suggestions', { preHandler: requireUser }, async (req, reply) => {
    const q = z
      .object({
        document_id: z.uuid(),
        limit: z.coerce.number().int().min(1).max(20).default(8),
      })
      .parse(req.query);
    if (!embedder) return { suggestions: [], reason: 'semantic_search_off' };
    return withUser(db, req.userId as string, async (tx) => {
      const doc = (
        await sql<{ title: string; text: string; projects: string | null }>`
          select d.title, d.content_text as text,
                 (select string_agg(distinct p.title, '; ')
                    from writing.project_item i join writing.project p on p.id = i.project_id
                   where i.document_id = d.id and i.deleted_at is null) as projects
            from writing.document d where d.id = ${q.document_id} and d.deleted_at is null`.execute(
          tx,
        )
      ).rows[0];
      if (!doc) return reply.code(404).send({ error: 'not_found' });
      const recent = doc.text.trim().slice(-RECENT_CHARS);
      if (recent.length < MIN_CHARS) return { suggestions: [], reason: 'too_short' };
      const query = [doc.projects, doc.title, recent].filter(Boolean).join('\n');
      // Passages already cited in any document of the same projects (or this one).
      const cited = new Set(
        (
          await sql<{ id: string }>`
            select p.id from writing.document_citation dc
              join writing.citation c on c.id = dc.citation_id
              join study.anchor a on a.id = c.anchor_id
              join library.passage s on s.id = a.start_passage_id
              join library.passage e on e.id = a.end_passage_id
              join library.passage p on p.edition_id = a.edition_id and p.seq between s.seq and e.seq
             where dc.document_id = ${q.document_id}
                or dc.document_id in (
                     select i2.document_id from writing.project_item i1
                       join writing.project_item i2 on i2.project_id = i1.project_id
                      where i1.document_id = ${q.document_id} and i2.document_id is not null)`.execute(
            tx,
          )
        ).rows.map((r) => r.id),
      );
      const hits = (await semanticHits(tx, embedder, query, { limit: 40 })).filter(
        (h) => !cited.has(h.start_passage_id) && !cited.has(h.end_passage_id),
      );
      // A few from each book at most, so one book does not crowd out the rest.
      const perEdition = new Map<string, number>();
      const picked = hits
        .filter((h) => {
          const n = perEdition.get(h.edition_id) ?? 0;
          perEdition.set(h.edition_id, n + 1);
          return n < 3;
        })
        .slice(0, q.limit);
      if (picked.length === 0) return { suggestions: [] };
      const where = (
        await sql<Record<string, unknown> & { id: string }>`
          select p.id, p.section_id, p.passage_key, e.id as edition_id, e.abbreviation,
                 e.title as edition_title, e.csl->'author'->0->>'literal' as author,
                 coalesce(s.label, s.title) as section_label
            from library.passage p
            join library.edition e on e.id = p.edition_id
            left join library.section s on s.id = p.section_id
           where p.id = any(${picked.map((h) => h.start_passage_id)}::uuid[])`.execute(tx)
      ).rows;
      const at = new Map(where.map((w) => [w.id, w]));
      return {
        suggestions: picked.map((h) => ({
          ...at.get(h.start_passage_id),
          passage_id: h.start_passage_id,
          end_passage_id: h.end_passage_id,
          similarity: h.similarity,
          snippet: h.text.length > 320 ? `${h.text.slice(0, 320)}…` : h.text,
        })),
      };
    });
  });
}
