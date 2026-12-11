/**
 * Read-only library endpoints for the reader. Row-level security decides
 * which editions a user sees: the shared library plus their own private ones.
 *
 *   GET /api/library/editions
 *   GET /api/library/editions/:id/sections   (with each section's length in characters)
 *   GET /api/library/editions/:id/cover                  the source's cover picture, if kept
 *   GET /api/library/editions/:id/sections/:sectionId/passages
 *   GET /api/library/editions/:id/locate?ref=Jn 3:5&from=…  a reference (numbered as in edition `from`) → section and passage
 *   GET /api/library/search?q=…&edition=…                full-text search (one edition or all)
 *   GET /api/library/guide?ref=Jn 3:16                    Passage Guide: the passage in each Bible, and what discusses it
 *   GET /api/library/word?strong=G3056&edition=…          word study: a Strong's number's lexicon entry and where it is used
 *   GET /api/library/elsewhere                            sources the library links to but does not hold
 *   GET /api/library/editions/:id/package                 the whole edition, for reading offline
 *   GET /api/library/package-versions?ids=a,b             current package version of downloaded editions
 *   GET /api/library/manifest?ids=a,b                     content hashes of editions, for an export's manifest
 *   GET /api/library/study-pack                          cross-references and lexicons, for study offline
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  bibleOrd,
  bookByNum,
  formatReference,
  fromBibleOrd,
  mapChapter,
  parseReference,
  rangeRef,
} from '@rlw/core';
import { type Db, sql, type Tx, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type Embedder, type SemanticHit, semanticHits } from './embeddings.ts';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export function registerLibrary(
  app: FastifyInstance,
  db: Db,
  requireUser: Guard,
  /** Semantic search (4.1); without it, search is by words only. */
  embedder: Embedder | null = null,
  /** Where stored files live; without it, covers are not served. */
  storageDir: string | null = null,
) {
  const uid = (req: FastifyRequest) => req.userId as string;

  app.get('/api/library/editions', { preHandler: requireUser }, async (req) =>
    withUser(db, uid(req), async (tx) => ({
      editions: (
        await sql<Record<string, unknown>>`
          select e.id, e.title, e.abbreviation, e.language, e.versification, e.series, e.volume, e.shelf, e.catalogue_key,
                 e.license_status, e.license_name, e.license_url, e.rights_note, e.attribution_text,
                 e.text_locked, e.source_url, e.owner_user_id is not null as private,
                 e.uploaded_by_user as uploaded, e.csl->'author'->0->>'literal' as author,
                 w.title as work_title, w.kind as work_kind, w.date_display,
                 exists (select 1 from library.source_file c
                          where c.edition_id = e.id and c.role = 'cover') as has_cover
            from library.edition e join library.work w on w.id = e.work_id
           where e.status = 'ready'
           order by w.kind = 'scripture' desc, e.language = 'en' desc, e.title`.execute(tx)
      ).rows,
    })),
  );

  app.get('/api/library/editions/:id/cover', { preHandler: requireUser }, async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    if (!storageDir) return reply.code(404).send({ error: 'not_found' });
    const file = await withUser(db, uid(req), async (tx) => {
      const { rows } = await sql<{ storage_key: string; media_type: string }>`
        select storage_key, media_type from library.source_file
         where edition_id = ${id} and role = 'cover'
         order by created_at limit 1`.execute(tx);
      return rows[0];
    });
    if (!file) return reply.code(404).send({ error: 'not_found' });
    const bytes = await readFile(join(storageDir, file.storage_key)).catch(() => null);
    if (!bytes) return reply.code(404).send({ error: 'not_found' });
    // Stored files never change: a cover can be kept as long as the browser likes.
    return reply
      .header('content-type', file.media_type)
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(bytes);
  });

  app.get('/api/library/editions/:id/sections', { preHandler: requireUser }, async (req, reply) => {
    const id = z.uuid().parse((req.params as { id: string }).id);
    return withUser(db, uid(req), async (tx) => {
      const found = await sql`select 1 from library.edition where id = ${id}`.execute(tx);
      if (found.rows.length === 0) return reply.code(404).send({ error: 'not_found' });
      const { rows } = await sql<Record<string, unknown>>`
        select s.id, s.parent_id, s.kind, s.label, s.title, s.canon_ref,
               exists (select 1 from library.passage p where p.section_id = s.id) as has_text,
               (select coalesce(sum(length(p.text)), 0) from library.passage p
                 where p.section_id = s.id)::int as chars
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
                   p.page_start, p.page_end, p.page_breaks, p.canon_ref, p.geometry,
                   p.text_status, p.ocr_confidence,
                   case when p.kjv_range is distinct from p.canon_range
                        then lower(p.kjv_range) end as kjv_ord
              from library.passage p
             where p.edition_id = ${params.id} and p.section_id = ${params.sectionId}
             order by p.seq`.execute(tx)
        ).rows.map(({ kjv_ord, ...p }) => {
          // A verse this Bible numbers differently from English Bibles: its
          // English reference, so a parallel column can line up with it.
          if (typeof kjv_ord !== 'number') return p;
          const v = fromBibleOrd(kjv_ord);
          const book = bookByNum(v.book);
          return book ? { ...p, kjv_ref: `${book.osis}.${v.chapter}.${v.verse}` } : p;
        });
        const pageIdx = new Set<number>();
        for (const p of passages) {
          for (const i of [p.page_start, p.page_end]) if (typeof i === 'number') pageIdx.add(i);
          for (const b of p.page_breaks as { page_index: number }[]) pageIdx.add(b.page_index);
        }
        const rows =
          pageIdx.size === 0
            ? []
            : (
                await sql<{
                  page_index: number;
                  page_label: string | null;
                  width: number | null;
                  height: number | null;
                }>`
                  select page_index, page_label, width, height from library.page
                   where edition_id = ${params.id} and page_index = any(${[...pageIdx]}::int[])`.execute(
                  tx,
                )
              ).rows;
        const pages = Object.fromEntries(rows.map((r) => [r.page_index, r.page_label]));
        // Page sizes in PDF points, for drawing on the original pages (3.1).
        const page_sizes = Object.fromEntries(
          rows.flatMap((r) => (r.width && r.height ? [[r.page_index, [r.width, r.height]]] : [])),
        );
        return { passages, pages, page_sizes };
      });
    },
  );

  app.get('/api/library/editions/:id/locate', { preHandler: requireUser }, async (req, reply) => {
    const id = z.uuid().parse((req.params as { id: string }).id);
    const q = z
      .object({ ref: z.string().min(1).max(100), from: z.uuid().optional() })
      .parse(req.query);
    const parsed = parseReference(q.ref);
    if (!parsed) return reply.code(400).send({ error: 'not_a_reference' });
    return withUser(db, uid(req), async (tx) => {
      const ed = (
        await sql<{ versification: string | null }>`
          select versification from library.edition where id = ${id}`.execute(tx)
      ).rows[0];
      if (!ed) return reply.code(404).send({ error: 'not_found' });
      const label = formatReference(parsed);
      // Through English (KJV) numbering, once the versification mapping is
      // loaded: the reference is in the numbering of `from` (the Bible it
      // came from) or else English, and lands on the verse this edition
      // numbers as the same one.
      const wanted = bibleOrd({
        book: parsed.book.num,
        chapter: parsed.chapter,
        verse: parsed.verse ?? 1,
      });
      const hit = (
        await sql<{ section_id: string; passage_key: string; canon_ref: string | null }>`
          with k as (
            select coalesce((select library.kjv_ord(f.versification, ${wanted}::int)
                               from library.edition f where f.id = ${q.from ?? null}::uuid),
                            ${wanted}::int) as ord)
          select p.section_id, p.passage_key, p.canon_ref
            from library.passage p, k
           where p.edition_id = ${id} and p.kind = 'verse' and p.kjv_range @> k.ord
             and exists (select 1 from library.versification_rule)
           order by p.seq limit 1`.execute(tx)
      ).rows[0];
      if (hit) {
        const [, c, v] = (hit.canon_ref ?? '').split('.');
        const moved =
          c !== undefined &&
          (Number(c) !== parsed.chapter || (parsed.verse !== null && Number(v) !== parsed.verse));
        return {
          section_id: hit.section_id,
          passage_key: parsed.verse === null ? null : hit.passage_key,
          label,
          mapped_to: moved
            ? `${parsed.book.name} ${c}${parsed.verse !== null && v ? `:${v}` : ''}`
            : null,
        };
      }
      const mapped = mapChapter(parsed.book, parsed.chapter, parsed.verse, ed.versification);
      const chapterRef = `${parsed.book.osis}.${mapped.chapter}`;
      const section = (
        await sql<{ id: string }>`
          select id from library.section
           where edition_id = ${id} and canon_ref = ${chapterRef} and kind = 'chapter'`.execute(tx)
      ).rows[0];
      if (!section) return reply.code(404).send({ error: 'not_in_edition', label });
      let passageKey: string | null = null;
      if (mapped.verse !== null) {
        const ord = bibleOrd({
          book: parsed.book.num,
          chapter: mapped.chapter,
          verse: mapped.verse,
        });
        passageKey =
          (
            await sql<{ passage_key: string }>`
              select passage_key from library.passage
               where edition_id = ${id} and section_id = ${section.id} and canon_range @> ${ord}::int
               order by seq limit 1`.execute(tx)
          ).rows[0]?.passage_key ?? null;
      }
      return {
        section_id: section.id,
        passage_key: passageKey,
        label,
        // Set when this edition numbers the passage differently (e.g. Septuagint Psalms).
        mapped_to: mapped.shifted
          ? `${parsed.book.name} ${mapped.chapter}${mapped.verse ? `:${mapped.verse}` : ''}`
          : null,
      };
    });
  });

  /**
   * The Passage Guide for a verse, a few verses or a chapter: the passage in
   * every Bible edition the user can read, and the paragraphs elsewhere in
   * the library (commentaries, homilies, treatises) that cite it. A paragraph
   * citing exactly these verses comes before one citing the whole chapter.
   * Cross-references come with their text from `edition` (the Bible being
   * read), or else from the first Bible listed.
   */
  app.get('/api/library/guide', { preHandler: requireUser }, async (req, reply) => {
    const q = z
      .object({ ref: z.string().min(1).max(100), edition: z.uuid().optional() })
      .parse(req.query);
    const parsed = parseReference(q.ref);
    if (!parsed) return reply.code(400).send({ error: 'not_a_reference' });
    const at = (verse: number) =>
      bibleOrd({ book: parsed.book.num, chapter: parsed.chapter, verse });
    const nativeRange = `[${at(parsed.verse ?? 0)},${at(parsed.verseEnd ?? parsed.verse ?? 999)}]`;
    return withUser(db, uid(req), async (tx) => {
      // The reference is in the numbering of the Bible being read (`edition`):
      // everything below compares English (KJV) numbering, so take the same
      // verses' English range from that Bible's passages when it numbers
      // differently (Septuagint Psalm 22 is Psalm 23).
      const english = q.edition
        ? (
            await sql<{ lo: number | null; hi: number | null }>`
              select min(lower(p.kjv_range)) as lo, max(upper(p.kjv_range)) - 1 as hi
                from library.passage p
                join library.edition e on e.id = p.edition_id
               where p.edition_id = ${q.edition} and p.kind = 'verse'
                 and e.versification is not null and e.versification <> 'KJV'
                 and p.canon_range && ${nativeRange}::int4range`.execute(tx)
          ).rows[0]
        : undefined;
      const start = english?.lo ?? at(parsed.verse ?? 0);
      const end = english?.hi ?? at(parsed.verseEnd ?? parsed.verse ?? 999);
      const range = `[${start},${end}]`;
      const verses = (
        await sql<{
          edition_id: string;
          abbreviation: string | null;
          title: string;
          language: string;
          section_id: string;
          id: string;
          passage_key: string;
          text: string;
        }>`
          select e.id as edition_id, e.abbreviation, e.title, e.language,
                 p.section_id, p.id, p.passage_key, p.text
            from library.passage p
            join library.edition e on e.id = p.edition_id
            join library.work w on w.id = e.work_id
           where w.kind = 'scripture' and p.kind = 'verse'
             and p.kjv_range && ${range}::int4range
           order by e.abbreviation nulls last, e.title, p.seq
           limit 400`.execute(tx)
      ).rows;
      const editions: {
        edition_id: string;
        abbreviation: string | null;
        title: string;
        language: string;
        section_id: string;
        passages: { id: string; passage_key: string; text: string }[];
      }[] = [];
      for (const v of verses) {
        let ed = editions.at(-1);
        if (ed?.edition_id !== v.edition_id) {
          ed = {
            edition_id: v.edition_id,
            abbreviation: v.abbreviation,
            title: v.title,
            language: v.language,
            section_id: v.section_id,
            passages: [],
          };
          editions.push(ed);
        }
        if (ed.passages.length < 40)
          ed.passages.push({ id: v.id, passage_key: v.passage_key, text: v.text });
      }
      const discussed = (
        await sql<Record<string, unknown>>`
          select distinct on (p.id)
                 e.id as edition_id, e.abbreviation, e.title as edition_title,
                 w.title as work_title, w.kind as work_kind, w.date_display,
                 (select string_agg(pe.name, ', ' order by wa.seq)
                    from library.work_author wa join library.person pe on pe.id = wa.person_id
                   where wa.work_id = w.id) as author,
                 p.section_id, s.label as section_label, s.title as section_title,
                 p.id as passage_id, p.passage_key, p.text, m.span_start,
                 upper(m.canon_range) - lower(m.canon_range) as width
            from library.scripture_mention m
            join library.passage p on p.id = m.passage_id
            join library.edition e on e.id = p.edition_id
            join library.work w on w.id = e.work_id
            left join library.section s on s.id = p.section_id
           where m.canon_range && ${range}::int4range and w.kind <> 'scripture'
           order by p.id, width`.execute(tx)
      ).rows;
      const textFrom = editions.some((e) => e.edition_id === q.edition)
        ? (q.edition as string)
        : (editions[0]?.edition_id ?? null);
      const crossRefs = (
        await sql<{
          start: number;
          end: number;
          votes: number;
          text: string | null;
          section_id: string | null;
          passage_id: string | null;
        }>`
          with x as (
            select to_range, max(votes) as votes from library.cross_reference
             where from_ord between ${start} and ${end} and votes > 0
               and not to_range && ${range}::int4range
             group by to_range
             order by votes desc, to_range limit 50)
          select lower(x.to_range) as start, upper(x.to_range) - 1 as end, x.votes,
                 t.text, t.section_id, t.passage_id
            from x
            left join lateral (
              select left(string_agg(p.text, ' ' order by p.seq), 400) as text,
                     (array_agg(p.section_id order by p.seq))[1] as section_id,
                     (array_agg(p.id order by p.seq))[1] as passage_id
                from library.passage p
               where p.edition_id = ${textFrom}::uuid and p.kind = 'verse'
                 and p.kjv_range && x.to_range) t on true
           order by x.votes desc, x.to_range`.execute(tx)
      ).rows;
      discussed.sort(
        (a, b) =>
          (a.width as number) - (b.width as number) ||
          String(a.work_title).localeCompare(String(b.work_title)),
      );
      return {
        label: formatReference(parsed),
        editions,
        cross_references: crossRefs.map((x) => ({
          ...rangeRef(x.start, x.end),
          votes: x.votes,
          text: x.text,
          // Where it is in that Bible, to open it there.
          edition_id: x.passage_id ? textFrom : null,
          section_id: x.section_id,
          passage_id: x.passage_id,
        })),
        discussed: discussed.slice(0, 60).map(({ width, ...d }) => ({
          ...d,
          // Cites just these verses (or a few around them), not a whole chapter or more.
          exact: (width as number) < 1000,
        })),
      };
    });
  });

  /**
   * Word study for a Strong's number: its lexicon entry, and the verses that
   * use it in one Bible (`edition` if it marks this word, else the Bible
   * that uses it most), with how that Bible renders it.
   */
  app.get('/api/library/word', { preHandler: requireUser }, async (req, reply) => {
    const q = z
      .object({
        strong: z.string().regex(/^[HGhg]0*[1-9]\d{0,4}$/),
        edition: z.uuid().optional(),
      })
      .parse(req.query);
    const strong = `${q.strong[0]?.toUpperCase()}${Number(q.strong.slice(1))}`;
    return withUser(db, uid(req), async (tx) => {
      const entry =
        (
          await sql<Record<string, string | null>>`
            select l.strong, l.lemma, l.transliteration, l.pronunciation, l.definition,
                   l.kjv_usage, l.derivation, d.attribution_text as attribution
              from library.lexicon_entry l join library.dataset d on d.key = l.dataset
             where l.strong = ${strong}`.execute(tx)
        ).rows[0] ?? null;
      const editions = (
        await sql<{ edition_id: string; abbreviation: string | null; title: string; n: number }>`
          select o.edition_id, e.abbreviation, e.title, count(*)::int as n
            from library.word_occurrence o join library.edition e on e.id = o.edition_id
           where o.strong = ${strong}
           group by o.edition_id, e.abbreviation, e.title
           order by count(*) desc`.execute(tx)
      ).rows;
      const ed = editions.find((e) => e.edition_id === q.edition) ?? editions[0];
      if (!entry && !ed) return reply.code(404).send({ error: 'not_found' });
      if (!ed)
        return {
          strong,
          entry,
          edition: null,
          editions: [],
          count: 0,
          renderings: [],
          occurrences: [],
        };
      const words = (
        await sql<{
          passage_id: string;
          section_id: string;
          passage_key: string;
          canon_ref: string | null;
          text: string;
          start: number;
          end: number;
          word: string;
        }>`
          select p.id as passage_id, p.section_id, p.passage_key, p.canon_ref, p.text,
                 o.span_start as start, o.span_end as end,
                 substr(p.text, o.span_start + 1, o.span_end - o.span_start) as word
            from library.word_occurrence o join library.passage p on p.id = o.passage_id
           where o.strong = ${strong} and o.edition_id = ${ed.edition_id}::uuid
           order by p.seq, o.span_start`.execute(tx)
      ).rows;
      const renderings = new Map<string, number>();
      for (const w of words) {
        const form = w.word
          .toLowerCase()
          .replace(/[^\p{L}\p{M}' -]/gu, '')
          .trim();
        if (form) renderings.set(form, (renderings.get(form) ?? 0) + 1);
      }
      // One row per verse, with every place the word is in it.
      const verses: {
        passage_id: string;
        section_id: string;
        passage_key: string;
        label: string;
        text: string;
        spans: [number, number][];
      }[] = [];
      for (const w of words) {
        const last = verses.at(-1);
        if (last?.passage_id === w.passage_id) {
          last.spans.push([w.start, w.end]);
          continue;
        }
        if (verses.length === 300) break;
        const ref = w.canon_ref ? parseReference(w.canon_ref) : null;
        verses.push({
          passage_id: w.passage_id,
          section_id: w.section_id,
          passage_key: w.passage_key,
          label: ref ? formatReference(ref) : w.passage_key,
          text: w.text,
          spans: [[w.start, w.end]],
        });
      }
      return {
        strong,
        entry,
        edition: { edition_id: ed.edition_id, abbreviation: ed.abbreviation, title: ed.title },
        editions: editions.map(({ edition_id, abbreviation, title, n }) => ({
          edition_id,
          abbreviation,
          title,
          count: n,
        })),
        count: ed.n,
        renderings: [...renderings]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 12)
          .map(([text, count]) => ({ text, count })),
        occurrences: verses,
      };
    });
  });

  app.get('/api/library/search', { preHandler: requireUser }, async (req) => {
    const q = z
      .object({
        q: z.string().trim().min(1).max(200),
        edition: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        /** 'words' for full-text only; by default meaning too, when embeddings are on. */
        mode: z.enum(['words', 'hybrid']).default('hybrid'),
      })
      .parse(req.query);
    return withUser(db, uid(req), async (tx) => {
      // One query per text-search configuration, so each uses the GIN index
      // with a constant query (English stemming for English, 'simple' for Greek and Hebrew).
      const configs = (
        await sql<{ cfg: string }>`
          select distinct fts_config::text as cfg from library.edition
           where status = 'ready' and (${q.edition ?? null}::uuid is null or id = ${q.edition ?? null}::uuid)`.execute(
          tx,
        )
      ).rows.map((r) => r.cfg);
      const hits: Record<string, unknown>[] = [];
      const counts: Record<string, number> = {};
      for (const cfg of configs) {
        const text = cfg === 'simple' ? sql`library.fold_marks(${q.q})` : sql`${q.q}`;
        const tsq = sql`websearch_to_tsquery(${cfg}::regconfig, ${text})`;
        const filter = sql`p.fts_config = ${cfg}::regconfig and p.tsv @@ ${tsq}
          and (${q.edition ?? null}::uuid is null or p.edition_id = ${q.edition ?? null}::uuid)`;
        for (const r of (
          await sql<{ edition_id: string; n: number }>`
            select p.edition_id, count(*)::int as n from library.passage p where ${filter}
             group by p.edition_id`.execute(tx)
        ).rows) {
          counts[r.edition_id] = r.n;
        }
        const rows = (
          await sql<Record<string, unknown>>`
            with top as (
              select p.id, p.edition_id, p.section_id, p.passage_key, p.kind, p.text, p.seq,
                     ts_rank(p.tsv, ${tsq}) as rank
                from library.passage p where ${filter}
               order by rank desc, p.seq limit ${q.limit})
            select t.id, t.edition_id, t.section_id, t.passage_key, t.kind, t.rank,
                   e.abbreviation, e.title as edition_title,
                   coalesce(s.label, s.title) as section_label, s.canon_ref as section_ref,
                   par.label as parent_label,
                   ts_headline(${cfg}::regconfig, t.text, ${tsq},
                     'StartSel=«, StopSel=», MaxWords=30, MinWords=12, MaxFragments=2, FragmentDelimiter=" … "') as snippet
              from top t
              join library.edition e on e.id = t.edition_id
              left join library.section s on s.id = t.section_id
              left join library.section par on par.id = s.parent_id
             order by t.rank desc, t.seq`.execute(tx)
        ).rows;
        hits.push(...rows);
      }
      hits.sort((a, b) => (b.rank as number) - (a.rank as number));
      if (!embedder || q.mode === 'words') return { hits: hits.slice(0, q.limit), counts };
      // Hybrid (4.1): passages found by meaning as well as by their words.
      const meaning = await semanticHits(tx, embedder, q.q, { edition: q.edition, limit: 40 });
      if (meaning.length === 0) return { hits: hits.slice(0, q.limit), counts };
      return { hits: await fuse(tx, hits, meaning, q.limit, !q.edition), counts };
    });
  });

  // A package version changes whenever any passage is added, removed or corrected
  // (corrections bump passage.text_version), so a device knows its copy is out of date.
  // For a Bible numbered differently from English Bibles it also counts the verses
  // the versification mapping renumbers, so a download picks up a newly loaded
  // mapping; KJV-numbered editions' versions are unaffected.
  const packageVersion = sql`count(*)::text || '.' || coalesce(sum(p.text_version), 0)::text
      || coalesce('.v' || nullif(count(*) filter (where p.kjv_range is distinct from p.canon_range), 0)::text, '')`;

  app.get('/api/library/editions/:id/package', { preHandler: requireUser }, async (req, reply) => {
    const id = z.uuid().parse((req.params as { id: string }).id);
    return withUser(db, uid(req), async (tx) => {
      const edition = (
        await sql<Record<string, unknown>>`
          select e.id, e.title, e.abbreviation, e.language, e.versification, e.series, e.volume, e.shelf, e.catalogue_key,
                 e.license_status, e.license_name, e.license_url, e.rights_note, e.attribution_text,
                 e.text_locked, e.source_url, e.owner_user_id is not null as private,
                 e.uploaded_by_user as uploaded, e.csl->'author'->0->>'literal' as author,
                 w.title as work_title, w.kind as work_kind
            from library.edition e join library.work w on w.id = e.work_id
           where e.id = ${id} and e.status = 'ready'`.execute(tx)
      ).rows[0];
      if (!edition) return reply.code(404).send({ error: 'not_found' });
      const sections = (
        await sql<Record<string, unknown>>`
          select s.id, s.parent_id, s.kind, s.label, s.title, s.canon_ref,
                 exists (select 1 from library.passage p where p.section_id = s.id) as has_text
            from library.section s where s.edition_id = ${id} order by s.seq`.execute(tx)
      ).rows;
      const passages = (
        await sql<Record<string, unknown>>`
          select p.id, p.section_id, p.seq, p.passage_key, p.kind, p.text, p.markup, p.text_version,
                 p.text_status, p.ocr_confidence,
                 p.page_start, p.page_end, p.page_breaks, p.canon_ref,
                 lower(p.canon_range) as canon_lo, upper(p.canon_range) as canon_hi,
                 lower(p.kjv_range) as kjv_lo, upper(p.kjv_range) as kjv_hi
            from library.passage p where p.edition_id = ${id} order by p.seq`.execute(tx)
      ).rows;
      const pages = (
        await sql<{ page_index: number; page_label: string | null }>`
          select page_index, page_label from library.page
           where edition_id = ${id} order by page_index`.execute(tx)
      ).rows;
      const version = (
        await sql<{ v: string }>`
          select ${packageVersion} as v from library.passage p where p.edition_id = ${id}`.execute(
          tx,
        )
      ).rows[0]?.v;
      // Large (a Bible is several MB of JSON): compressed by the proxy in front, and cached by the device.
      reply.header('cache-control', 'private, no-store');
      return { version, edition, sections, passages, pages };
    });
  });

  /**
   * Study helps for reading offline: the cross-references and the lexicons,
   * in one download. `version` changes when any of their datasets is
   * re-imported; ?version_only=1 returns just that, to check for updates.
   */
  const studyPackVersion = (tx: Tx) =>
    sql<{ v: string | null }>`
      select md5(string_agg(key || encode(sha256, 'hex'), ',' order by key)) as v
        from library.dataset
       where key in (select distinct dataset from library.cross_reference)
          or key in (select distinct dataset from library.lexicon_entry)`
      .execute(tx)
      .then((r) => r.rows[0]?.v ?? null);

  app.get('/api/library/study-pack', { preHandler: requireUser }, async (req, reply) => {
    const q = z.object({ version_only: z.literal('1').optional() }).parse(req.query);
    return withUser(db, uid(req), async (tx) => {
      const version = await studyPackVersion(tx);
      if (q.version_only || !version) return { version };
      const datasets = (
        await sql<{ key: string; title: string; attribution_text: string }>`
          select key, title, attribution_text from library.dataset
           where key in (select distinct dataset from library.cross_reference)
              or key in (select distinct dataset from library.lexicon_entry)
           order by key`.execute(tx)
      ).rows;
      // Flat [from, first, last, votes, …]: about 340,000 pairs stay a few MB.
      const pairs = (
        await sql<{ f: number; s: number; e: number; v: number }>`
          select from_ord as f, lower(to_range) as s, upper(to_range) - 1 as e, max(votes) as v
            from library.cross_reference where votes > 0
           group by from_ord, to_range order by from_ord, to_range`.execute(tx)
      ).rows;
      const cross_references = new Array<number>(pairs.length * 4);
      pairs.forEach((x, i) => {
        cross_references[i * 4] = x.f;
        cross_references[i * 4 + 1] = x.s;
        cross_references[i * 4 + 2] = x.e;
        cross_references[i * 4 + 3] = x.v;
      });
      const lexicon = (
        await sql<Record<string, string | null>>`
          select l.strong, l.lemma, l.transliteration, l.pronunciation, l.definition,
                 l.kjv_usage, l.derivation, d.attribution_text as attribution
            from library.lexicon_entry l join library.dataset d on d.key = l.dataset
           order by l.strong`.execute(tx)
      ).rows;
      reply.header('cache-control', 'private, no-store');
      return { version, datasets, cross_references, lexicon };
    });
  });

  app.get('/api/library/package-versions', { preHandler: requireUser }, async (req) => {
    const { ids } = z.object({ ids: z.string().max(4000) }).parse(req.query);
    const list = ids.split(',').filter(Boolean);
    const valid = z.array(z.uuid()).max(100).parse(list);
    return withUser(db, uid(req), async (tx) => {
      const rows = (
        await sql<{ edition_id: string; v: string }>`
          select e.id as edition_id,
                 (select ${packageVersion} from library.passage p where p.edition_id = e.id) as v
            from library.edition e
           where e.id = any(${valid}::uuid[]) and e.status = 'ready'`.execute(tx)
      ).rows;
      // An edition missing here was removed, or is no longer visible to this account.
      return { versions: Object.fromEntries(rows.map((r) => [r.edition_id, r.v])) };
    });
  });

  // The content hash of an edition's text (2.4): sha256 over the sha256 of each
  // passage's text (library.passage.text_hash), in reading order. Anyone with
  // the same text can compute it again; any correction to any passage changes it.
  app.get('/api/library/manifest', { preHandler: requireUser }, async (req) => {
    const { ids } = z.object({ ids: z.string().max(4000) }).parse(req.query);
    const valid = z.array(z.uuid()).max(100).parse(ids.split(',').filter(Boolean));
    return withUser(db, uid(req), async (tx) => ({
      editions: (
        await sql<{ id: string; content_hash: string; passages: number; package_version: string }>`
          select e.id,
                 encode(sha256(coalesce(string_agg(p.text_hash, ''::bytea order by p.seq), ''::bytea)),
                        'hex') as content_hash,
                 count(p.id)::int as passages,
                 ${packageVersion} as package_version
            from library.edition e left join library.passage p on p.edition_id = e.id
           where e.id = any(${valid}::uuid[]) and e.status = 'ready'
           group by e.id`.execute(tx)
      ).rows,
    }));
  });

  app.get('/api/library/elsewhere', { preHandler: requireUser }, async (req) =>
    withUser(db, uid(req), async (tx) => ({
      resources: (
        await sql<Record<string, unknown>>`
          select id, collection, author, tradition, themes, works, rights_status, rights_note,
                 provider, url, priority
            from library.external_resource
           order by collection, priority, author`.execute(tx)
      ).rows,
    })),
  );
}

/** Reciprocal-rank fusion constant: how much a top rank outweighs the next ones. */
const RRF_K = 60;
/** In a search of the whole library, at most this many hits from one edition. */
const PER_EDITION = 8;
/**
 * Passages found by meaning but not by their words: at most this many, and
 * only those within this much similarity of the best (the model's scores sit
 * close together, so further down is mostly noise).
 */
const MEANING_ONLY = 10;
const MEANING_MARGIN = 0.03;

/**
 * Words and meaning together (4.1): reciprocal-rank fusion of the full-text
 * hits and the semantic chunks. A chunk counts for the full-text hits that
 * fall inside it; a chunk with none is shown by its first passage, marked as
 * found by meaning, with its own text as the snippet.
 */
async function fuse(
  tx: Tx,
  words: Record<string, unknown>[],
  meaning: SemanticHit[],
  limit: number,
  diversify: boolean,
): Promise<Record<string, unknown>[]> {
  const score = new Map<string, number>();
  const how = new Map<string, 'words' | 'meaning' | 'both'>();
  const byId = new Map<string, Record<string, unknown>>();
  words.forEach((h, i) => {
    const id = h.id as string;
    byId.set(id, h);
    score.set(id, 1 / (RRF_K + i + 1));
    how.set(id, 'words');
  });
  // The passages in each chunk, to see which word hits it covers.
  const inside = (
    await sql<{ chunk: string; id: string }>`
      select c.id as chunk, p.id
        from ai.library_chunk c
        join library.passage s on s.id = c.start_passage_id
        join library.passage e on e.id = c.end_passage_id
        join library.passage p on p.edition_id = c.edition_id and p.seq between s.seq and e.seq
       where c.id = any(${meaning.map((m) => m.chunk_id)}::uuid[])`.execute(tx)
  ).rows;
  const members = new Map<string, string[]>();
  for (const r of inside) members.set(r.chunk, [...(members.get(r.chunk) ?? []), r.id]);
  const snippets = new Map<string, string>();
  /** A passage found by meaning stands for its chunk: where the chunk ends. */
  const ends = new Map<string, string>();
  const best = meaning[0]?.similarity ?? 0;
  let alone = 0;
  meaning.forEach((m, i) => {
    const add = 1 / (RRF_K + i + 1);
    const covered = (members.get(m.chunk_id) ?? []).filter((id) => byId.has(id));
    if (covered.length > 0) {
      for (const id of covered) {
        score.set(id, (score.get(id) ?? 0) + add);
        how.set(id, 'both');
      }
      return;
    }
    const id = m.start_passage_id;
    // Found by meaning alone: only the few nearly as close as the best match.
    if (!score.has(id) && (m.similarity < best - MEANING_MARGIN || alone >= MEANING_ONLY)) return;
    if (!score.has(id)) alone++;
    if (!score.has(id)) {
      how.set(id, 'meaning');
      ends.set(id, m.end_passage_id);
      snippets.set(id, m.text.length > 260 ? `${m.text.slice(0, 260).trimEnd()}…` : m.text);
    }
    score.set(id, (score.get(id) ?? 0) + add);
  });
  // What the reader shows for passages found only by meaning.
  const missing = [...score.keys()].filter((id) => !byId.has(id));
  if (missing.length > 0) {
    const rows = (
      await sql<Record<string, unknown>>`
        select p.id, p.edition_id, p.section_id, p.passage_key, p.kind,
               e.abbreviation, e.title as edition_title,
               coalesce(s.label, s.title) as section_label, s.canon_ref as section_ref,
               par.label as parent_label
          from library.passage p
          join library.edition e on e.id = p.edition_id
          left join library.section s on s.id = p.section_id
          left join library.section par on par.id = s.parent_id
         where p.id = any(${missing}::uuid[])`.execute(tx)
    ).rows;
    const endKeys = new Map(
      (
        await sql<{ id: string; passage_key: string }>`
          select id, passage_key from library.passage
           where id = any(${[...ends.values()]}::uuid[])`.execute(tx)
      ).rows.map((r) => [r.id, r.passage_key]),
    );
    for (const r of rows) {
      const end = ends.get(r.id as string);
      byId.set(r.id as string, {
        ...r,
        snippet: snippets.get(r.id as string),
        end_passage_key: end && end !== r.id ? (endKeys.get(end) ?? null) : null,
      });
    }
  }
  const ranked = [...score.entries()]
    .filter(([id]) => byId.has(id))
    .sort((a, b) => b[1] - a[1])
    .map(
      ([id, rrf]): Record<string, unknown> => ({ ...byId.get(id), rank: rrf, match: how.get(id) }),
    );
  if (!diversify) return ranked.slice(0, limit);
  // One prolific edition does not drown the rest.
  const per = new Map<string, number>();
  const out: Record<string, unknown>[] = [];
  for (const h of ranked) {
    const n = per.get(h.edition_id as string) ?? 0;
    if (n >= PER_EDITION) continue;
    per.set(h.edition_id as string, n + 1);
    out.push(h);
    if (out.length >= limit) break;
  }
  return out;
}
