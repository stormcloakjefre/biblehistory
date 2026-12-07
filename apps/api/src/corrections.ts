/**
 * Checking text against the page (milestone 3.3).
 *
 *   POST /api/library/passages/:id/text       correct a passage, or mark it checked
 *   GET  /api/library/passages/:id/revisions  its earlier wordings
 *   POST /api/study/anchors/:id/accept        keep a mark on the corrected words
 *
 * Only the owner of an uploaded book may change its text: row-level security
 * on library.passage allows nothing else, and an edition whose licence
 * forbids changes refuses in its text guard. The guard also keeps every
 * earlier wording in library.passage_revision.
 *
 * After a correction, every mark and citation over the passage is found again
 * from its quoted words and their context (relocateAnchor in @rlw/core). One
 * that is found moves with the text (status reanchored); one whose words were
 * themselves corrected is flagged needs_review for its owner to decide,
 * never silently pointed at different words.
 */
import { type LineBox, offsetMap, relocateAnchor, remapGeometry } from '@rlw/core';
import { type Db, sql, type Tx, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

const Correction = z.object({
  /** The corrected text; the same text with `checked` marks it checked against the page. */
  text: z.string().min(1).max(100_000),
  /** The version the correction was made against; an older one is refused. */
  text_version: z.number().int().min(1),
  /** Read against the page and found right (status verified, not just corrected). */
  checked: z.boolean().default(false),
});

interface Markup {
  start: number;
  end: number;
  [k: string]: unknown;
}

export interface Reanchored {
  moved: number;
  needs_review: number;
}

/** Find every mark over a passage again after its text changed. */
export async function reanchorPassage(
  tx: Tx,
  passageId: string,
  /** Passages not to place marks on (old passages a new reading dropped, 3.4). */
  exclude: ReadonlySet<string> = new Set(),
): Promise<Reanchored> {
  const anchors = (
    await sql<{
      id: string;
      edition_id: string;
      start_passage_id: string;
      start_offset: number;
      end_passage_id: string;
      end_offset: number;
      exact: string;
      prefix: string;
      suffix: string;
      status: string;
      s_seq: number;
      e_seq: number;
    }>`
      select a.id, a.edition_id, a.start_passage_id, a.start_offset, a.end_passage_id,
             a.end_offset, a.exact, a.prefix, a.suffix, a.status, s.seq as s_seq, e.seq as e_seq
        from library.passage p
        join study.anchor a on a.edition_id = p.edition_id
        join library.passage s on s.id = a.start_passage_id
        join library.passage e on e.id = a.end_passage_id
       where p.id = ${passageId} and s.seq <= p.seq and e.seq >= p.seq`.execute(tx)
  ).rows;
  const out: Reanchored = { moved: 0, needs_review: 0 };
  for (const a of anchors) {
    // The anchor's passages and one on each side, in case its words moved across.
    const passages = (
      await sql<{ id: string; text: string }>`
        select id, text from library.passage
         where edition_id = ${a.edition_id} and seq between ${a.s_seq - 1} and ${a.e_seq + 1}
         order by seq`.execute(tx)
    ).rows.filter((p) => !exclude.has(p.id));
    const found = relocateAnchor(passages, a);
    if (!found) {
      await sql`update study.anchor set status = 'needs_review' where id = ${a.id}`.execute(tx);
      out.needs_review++;
      continue;
    }
    const same =
      found.start.passageId === a.start_passage_id &&
      found.start.offset === a.start_offset &&
      found.end.passageId === a.end_passage_id &&
      found.end.offset === a.end_offset;
    // Setting the offsets runs the anchor guard, which checks the words and
    // records the passage's new text version.
    await sql`
      update study.anchor
         set start_passage_id = ${found.start.passageId}, start_offset = ${found.start.offset},
             end_passage_id = ${found.end.passageId}, end_offset = ${found.end.offset},
             status = ${same && a.status === 'ok' ? 'ok' : 'reanchored'}
       where id = ${a.id}`.execute(tx);
    if (!same) out.moved++;
  }
  return out;
}

export function registerCorrections(app: FastifyInstance, db: Db, requireUser: Guard) {
  const uid = (req: FastifyRequest) => req.userId as string;

  app.post('/api/library/passages/:id/text', { preHandler: requireUser }, async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = Correction.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid' });
    const text = body.data.text.normalize('NFC');
    return withUser(db, uid(req), async (tx) => {
      const p = (
        await sql<{
          text: string;
          text_version: number;
          text_status: string;
          geometry: LineBox[] | null;
          markup: Markup[];
          page_breaks: { offset: number; page_index: number }[];
          mine: boolean;
        }>`
          select p.text, p.text_version, p.text_status, p.geometry, p.markup, p.page_breaks,
                 (e.uploaded_by_user and e.owner_user_id = core.current_user_id()) as mine
            from library.passage p join library.edition e on e.id = p.edition_id
           where p.id = ${id}
           for update of p`.execute(tx)
      ).rows[0];
      if (!p) return reply.code(404).send({ error: 'not_found' });
      if (!p.mine)
        return reply.code(403).send({
          error: 'not_yours',
          message: 'Only books you uploaded can be corrected.',
        });
      if (body.data.text_version !== p.text_version)
        return reply.code(409).send({
          error: 'stale',
          message: 'This passage was changed elsewhere. Look at it again before correcting it.',
          text: p.text,
          text_version: p.text_version,
        });
      const changed = text !== p.text;
      const status = body.data.checked ? 'verified' : changed ? 'user_corrected' : p.text_status;
      let reanchored: Reanchored = { moved: 0, needs_review: 0 };
      if (changed) {
        const map = offsetMap(p.text, text);
        const at = (o: number) => map(o);
        await sql`select set_config('app.text_change_reason',
                    ${p.text_status === 'ocr_unreviewed' ? 'ocr_correction' : 'user_correction'}, true)`.execute(
          tx,
        );
        await sql`
          update library.passage
             set text = ${text}, text_status = ${status},
                 geometry = ${p.geometry ? JSON.stringify(remapGeometry(p.geometry, at)) : null}::jsonb,
                 markup = ${JSON.stringify(
                   p.markup
                     .map((m) => ({ ...m, start: at(m.start), end: at(m.end) }))
                     .filter((m) => m.end > m.start || m.start === 0),
                 )}::jsonb,
                 page_breaks = ${JSON.stringify(
                   p.page_breaks.map((b) => ({ ...b, offset: at(b.offset) })),
                 )}::jsonb
           where id = ${id}`.execute(tx);
        reanchored = await reanchorPassage(tx, id);
      } else if (status !== p.text_status) {
        await sql`update library.passage set text_status = ${status} where id = ${id}`.execute(tx);
      }
      const row = (
        await sql<Record<string, unknown>>`
          select id, text, text_version, text_status, ocr_confidence, geometry, markup, page_breaks
            from library.passage where id = ${id}`.execute(tx)
      ).rows[0];
      return { passage: row, ...reanchored };
    });
  });

  app.get(
    '/api/library/passages/:id/revisions',
    { preHandler: requireUser },
    async (req, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      return withUser(db, uid(req), async (tx) => {
        const seen = await sql`select 1 from library.passage where id = ${id}`.execute(tx);
        if (seen.rows.length === 0) return reply.code(404).send({ error: 'not_found' });
        const revisions = (
          await sql`
            select text_version, text, reason, created_at from library.passage_revision
             where passage_id = ${id} order by text_version desc`.execute(tx)
        ).rows;
        return { revisions };
      });
    },
  );

  app.post('/api/study/anchors/:id/accept', { preHandler: requireUser }, async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return withUser(db, uid(req), async (tx) => {
      const a = (
        await sql<{
          exact: string;
          start_passage_id: string;
          start_offset: number;
          start_text_version: number;
          end_passage_id: string;
          end_offset: number;
          end_text_version: number;
        }>`
          select exact, start_passage_id, start_offset, start_text_version,
                 end_passage_id, end_offset, end_text_version
            from study.anchor where id = ${id} and user_id = core.current_user_id()`.execute(tx)
      ).rows[0];
      if (!a) return reply.code(404).send({ error: 'not_found' });
      // Where the mark's ends are in the corrected text: each end is carried
      // from the wording it was made against to the current one.
      const carry = async (passageId: string, version: number, offset: number) => {
        const row = (
          await sql<{ now: string; then: string | null }>`
            select p.text as now,
                   (select r.text from library.passage_revision r
                     where r.passage_id = p.id and r.text_version = ${version}) as then
              from library.passage p where p.id = ${passageId}`.execute(tx)
        ).rows[0] as { now: string; then: string | null };
        const mapped = row.then === null ? offset : offsetMap(row.then, row.now)(offset);
        return Math.min(mapped, [...row.now].length);
      };
      const start = await carry(a.start_passage_id, a.start_text_version, a.start_offset);
      let end = await carry(a.end_passage_id, a.end_text_version, a.end_offset);
      if (a.start_passage_id === a.end_passage_id) end = Math.max(start, end);
      const current = (
        await sql<{ t: string }>`
          select study.resolve_text(edition_id, start_passage_id, ${start}, end_passage_id, ${end}) as t
            from study.anchor where id = ${id}`.execute(tx)
      ).rows[0]?.t as string;
      // The mark takes the corrected words.
      await sql`
        update study.anchor
           set start_offset = ${start}, end_offset = ${end}, exact = ${current}, status = 'ok'
         where id = ${id}`.execute(tx);
      // A quotation of it now quotes the corrected words, and is checked again.
      await sql`
        update writing.citation
           set quoted_text = ${current}, verification = 'unverified',
               verified_at = null, verified_against_hash = null, updated_at = now()
         where anchor_id = ${id} and kind = 'quotation' and quoted_text = ${a.exact}`.execute(tx);
      return { exact: current };
    });
  });
}
