/**
 * Editions downloaded to this device (milestone 1.5b). A download is the
 * whole edition from GET /api/library/editions/:id/package, kept in the local
 * database: sections, passages with their markup, page labels, and a
 * full-text index of folded text (accents and case removed) for searching
 * offline. The reader reads a downloaded edition from here even when online.
 */
import {
  bibleOrd,
  foldForSearch,
  formatReference,
  mapChapter,
  parseReference,
  rangeRef,
  searchTerms,
} from '@rlw/core';
import type {
  Edition,
  GuideEdition,
  LexiconEntry,
  Passage,
  PassageGuide,
  SearchHit,
  Section,
  StudyPack,
  WordStudy,
} from '../api.ts';
import type { LocalDb, Statement } from './db.ts';

export interface PackagePassage extends Passage {
  section_id: string;
  seq: number;
  canon_lo: number | null;
  canon_hi: number | null;
  /** The same verses in English (KJV) numbering; absent from older packages. */
  kjv_lo?: number | null;
  kjv_hi?: number | null;
}
export interface EditionPackage {
  version: string;
  edition: Edition;
  sections: Section[];
  passages: PackagePassage[];
  pages: { page_index: number; page_label: string | null }[];
}

export interface Download {
  id: string;
  version: string;
  latest_version: string | null;
  edition: Edition;
  bytes: number;
  downloaded_at: string;
}

/** Statements per transaction when storing a download, so a big Bible does not hold one huge message. */
const CHUNK = 3000;

export class OfflineLibrary {
  constructor(private db: LocalDb) {}

  async downloads(): Promise<Download[]> {
    const rows = await this.db.query<Omit<Download, 'edition'> & { edition: string }>(
      'select * from offline_edition order by downloaded_at desc',
    );
    return rows.map((r) => ({ ...r, edition: JSON.parse(r.edition) as Edition }));
  }

  async has(editionId: string): Promise<boolean> {
    return (
      (await this.db.query('select 1 from offline_edition where id = ?', [editionId])).length > 0
    );
  }

  /** Store a package, replacing any older copy. The edition row is written last, so a half-stored copy is never used. */
  async store(pkg: EditionPackage, bytes: number, onProgress?: (done: number) => void) {
    const id = pkg.edition.id;
    await this.remove(id);
    const stmts: Statement[] = [];
    for (const [seq, s] of pkg.sections.entries())
      stmts.push({
        sql: 'insert into offline_section (id, edition_id, seq, kind, canon_ref, data) values (?, ?, ?, ?, ?, ?)',
        params: [s.id, id, seq, s.kind, s.canon_ref, JSON.stringify(s)],
      });
    for (const p of pkg.passages) {
      const { section_id, seq, canon_lo, canon_hi, kjv_lo, kjv_hi, ...passage } = p;
      stmts.push(
        {
          sql: `insert into offline_passage (id, edition_id, section_id, seq, passage_key, canon_lo, canon_hi,
                                             kjv_lo, kjv_hi, data)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            p.id,
            id,
            section_id,
            seq,
            p.passage_key,
            canon_lo,
            canon_hi,
            kjv_lo ?? canon_lo,
            kjv_hi ?? canon_hi,
            JSON.stringify(passage),
          ],
        },
        {
          sql: 'insert into offline_fts (folded, passage_id, edition_id) values (?, ?, ?)',
          params: [foldForSearch(p.text), p.id, id],
        },
      );
    }
    for (const pg of pkg.pages)
      stmts.push({
        sql: 'insert into offline_page (edition_id, page_index, label) values (?, ?, ?)',
        params: [id, pg.page_index, pg.page_label],
      });
    for (let i = 0; i < stmts.length; i += CHUNK) {
      await this.db.batch(stmts.slice(i, i + CHUNK));
      onProgress?.(Math.min(1, (i + CHUNK) / stmts.length));
    }
    await this.db.query(
      `insert into offline_edition (id, version, latest_version, edition, bytes, downloaded_at)
       values (?, ?, null, ?, ?, ?)`,
      [id, pkg.version, JSON.stringify(pkg.edition), bytes, new Date().toISOString()],
    );
  }

  async remove(editionId: string) {
    await this.db.batch([
      { sql: 'delete from offline_edition where id = ?', params: [editionId] },
      { sql: 'delete from offline_section where edition_id = ?', params: [editionId] },
      { sql: 'delete from offline_passage where edition_id = ?', params: [editionId] },
      { sql: 'delete from offline_page where edition_id = ?', params: [editionId] },
      { sql: 'delete from offline_fts where edition_id = ?', params: [editionId] },
    ]);
  }

  /** Record the server's current versions (an edition missing from `versions` is left as it is). */
  async setLatest(versions: Record<string, string>) {
    for (const [id, v] of Object.entries(versions))
      await this.db.query(
        'update offline_edition set latest_version = case when version = ? then null else ? end where id = ?',
        [v, v, id],
      );
  }

  // ------------------------------------------- the reader's data, offline
  async editions(): Promise<Edition[]> {
    return (await this.downloads()).map((d) => d.edition);
  }

  async sections(editionId: string): Promise<Section[]> {
    // Each section's length in characters, for page numbers through the book.
    const rows = await this.db.query<{ data: string; chars: number | null }>(
      `select s.data,
              (select sum(length(json_extract(p.data, '$.text'))) from offline_passage p
                where p.section_id = s.id) as chars
         from offline_section s where s.edition_id = ? order by s.seq`,
      [editionId],
    );
    return rows.map((r) => ({ ...(JSON.parse(r.data) as Section), chars: r.chars ?? 0 }));
  }

  async passages(
    editionId: string,
    sectionId: string,
  ): Promise<{ passages: Passage[]; pages: Record<string, string | null> }> {
    const rows = await this.db.query<{ data: string }>(
      'select data from offline_passage where section_id = ? order by seq',
      [sectionId],
    );
    const passages = rows.map((r) => JSON.parse(r.data) as Passage);
    const wanted = new Set<number>();
    for (const p of passages) {
      for (const i of [p.page_start, p.page_end]) if (typeof i === 'number') wanted.add(i);
      for (const b of p.page_breaks) wanted.add(b.page_index);
    }
    const pages: Record<string, string | null> = {};
    if (wanted.size > 0) {
      const list = [...wanted];
      const found = await this.db.query<{ page_index: number; label: string | null }>(
        `select page_index, label from offline_page
          where edition_id = ? and page_index in (${list.map(() => '?').join(',')})`,
        [editionId, ...list],
      );
      for (const f of found) pages[f.page_index] = f.label;
    }
    return { passages, pages };
  }

  /** "Jn 3:16" → section and passage, as the server's locate does (same versification mapping). */
  async locate(
    editionId: string,
    ref: string,
  ): Promise<
    | { section_id: string; passage_key: string | null; label: string; mapped_to: string | null }
    | { error: 'not_a_reference' | 'not_in_edition'; label?: string }
  > {
    const parsed = parseReference(ref);
    if (!parsed) return { error: 'not_a_reference' };
    const [d] = await this.downloads().then((all) => all.filter((x) => x.id === editionId));
    const versification = d?.edition.versification ?? null;
    const mapped = mapChapter(parsed.book, parsed.chapter, parsed.verse, versification);
    const label = formatReference(parsed);
    const [section] = await this.db.query<{ id: string }>(
      `select id from offline_section where edition_id = ? and canon_ref = ? and kind = 'chapter'`,
      [editionId, `${parsed.book.osis}.${mapped.chapter}`],
    );
    if (!section) return { error: 'not_in_edition', label };
    let passageKey: string | null = null;
    if (mapped.verse !== null) {
      const ord = bibleOrd({
        book: parsed.book.num,
        chapter: mapped.chapter,
        verse: mapped.verse,
      });
      const [p] = await this.db.query<{ passage_key: string }>(
        `select passage_key from offline_passage
          where section_id = ? and canon_lo <= ? and canon_hi > ? order by seq limit 1`,
        [section.id, ord, ord],
      );
      passageKey = p?.passage_key ?? null;
    }
    return {
      section_id: section.id,
      passage_key: passageKey,
      label,
      mapped_to: mapped.shifted
        ? `${parsed.book.name} ${mapped.chapter}${mapped.verse ? `:${mapped.verse}` : ''}`
        : null,
    };
  }

  // --------------------------------------------- study helps, offline
  async studyPack(): Promise<{
    version: string;
    datasets: StudyPack['datasets'];
    bytes: number;
    downloaded_at: string;
  } | null> {
    const [r] = await this.db.query<{
      version: string;
      datasets: string;
      bytes: number;
      downloaded_at: string;
    }>('select * from study_pack limit 1');
    return r ? { ...r, datasets: JSON.parse(r.datasets) as StudyPack['datasets'] } : null;
  }

  /** Store the cross-references and lexicons, replacing any older copy; the pack row is written last. */
  async storeStudyPack(pack: StudyPack, bytes: number, onProgress?: (done: number) => void) {
    await this.removeStudyPack();
    const stmts: Statement[] = [];
    const ROWS = 250;
    const x = pack.cross_references;
    for (let i = 0; i < x.length; i += ROWS * 4) {
      const part = x.slice(i, i + ROWS * 4);
      stmts.push({
        sql: `insert into study_xref (from_ord, to_lo, to_hi, votes) values ${Array.from(
          { length: part.length / 4 },
          () => '(?, ?, ?, ?)',
        ).join(', ')}`,
        params: part,
      });
    }
    for (const e of pack.lexicon)
      stmts.push({
        sql: 'insert into study_lexicon (strong, data) values (?, ?)',
        params: [e.strong, JSON.stringify(e)],
      });
    for (let i = 0; i < stmts.length; i += CHUNK) {
      await this.db.batch(stmts.slice(i, i + CHUNK));
      onProgress?.(Math.min(1, (i + CHUNK) / stmts.length));
    }
    await this.db.query(
      'insert into study_pack (version, datasets, bytes, downloaded_at) values (?, ?, ?, ?)',
      [pack.version, JSON.stringify(pack.datasets), bytes, new Date().toISOString()],
    );
  }

  async removeStudyPack() {
    await this.db.batch([
      { sql: 'delete from study_pack', params: [] },
      { sql: 'delete from study_xref', params: [] },
      { sql: 'delete from study_lexicon', params: [] },
    ]);
  }

  /**
   * The Passage Guide from this device: the verses in each downloaded Bible,
   * and related passages from the downloaded cross-references, with their
   * text from the Bible being read. What other books say about the passage
   * needs the server (its citations are not downloaded).
   */
  async guide(ref: string, editionId?: string | null): Promise<PassageGuide | null> {
    const parsed = parseReference(ref);
    if (!parsed) return null;
    const at = (verse: number) =>
      bibleOrd({ book: parsed.book.num, chapter: parsed.chapter, verse });
    const lo = at(parsed.verse ?? 0);
    const hi = at(parsed.verseEnd ?? parsed.verse ?? 999) + 1; // exclusive
    // In English numbering, through the Bible being read (as the server does).
    const [eng] = editionId
      ? await this.db.query<{ lo: number | null; hi: number | null }>(
          `select min(kjv_lo) as lo, max(kjv_hi) as hi from offline_passage
            where edition_id = ? and canon_lo < ? and canon_hi > ?
              and json_extract(data, '$.kind') = 'verse'`,
          [editionId, hi, lo],
        )
      : [];
    const start = eng?.lo ?? lo;
    const end = eng?.hi ?? hi;
    const rows = await this.db.query<{
      edition_id: string;
      edition: string;
      section_id: string;
      id: string;
      passage_key: string;
      data: string;
    }>(
      `select p.edition_id, e.edition, p.section_id, p.id, p.passage_key, p.data
         from offline_passage p join offline_edition e on e.id = p.edition_id
        where json_extract(e.edition, '$.work_kind') = 'scripture'
          and json_extract(p.data, '$.kind') = 'verse'
          and coalesce(p.kjv_lo, p.canon_lo) < ? and coalesce(p.kjv_hi, p.canon_hi) > ?
        order by p.edition_id, p.seq limit 400`,
      [end, start],
    );
    const editions: GuideEdition[] = [];
    for (const r of rows) {
      let ed = editions.find((e) => e.edition_id === r.edition_id);
      if (!ed) {
        const e = JSON.parse(r.edition) as Edition;
        ed = {
          edition_id: r.edition_id,
          abbreviation: e.abbreviation,
          title: e.title,
          language: e.language,
          section_id: r.section_id,
          passages: [],
        };
        editions.push(ed);
      }
      if (ed.passages.length < 40)
        ed.passages.push({
          id: r.id,
          passage_key: r.passage_key,
          text: (JSON.parse(r.data) as Passage).text,
        });
    }
    editions.sort(
      (a, b) =>
        (a.abbreviation ?? '\uffff').localeCompare(b.abbreviation ?? '\uffff') ||
        a.title.localeCompare(b.title),
    );
    const textFrom = editions.some((e) => e.edition_id === editionId)
      ? (editionId as string)
      : (editions[0]?.edition_id ?? null);
    const pairs = await this.db.query<{ lo: number; hi: number; votes: number }>(
      `select to_lo as lo, to_hi as hi, max(votes) as votes from study_xref
        where from_ord >= ? and from_ord < ? and not (to_lo < ? and to_hi >= ?)
        group by to_lo, to_hi order by votes desc, to_lo limit 50`,
      [start, end, end, start],
    );
    const cross_references = [];
    for (const x of pairs) {
      const verses = textFrom
        ? await this.db.query<{ id: string; section_id: string; data: string }>(
            `select id, section_id, data from offline_passage
              where edition_id = ? and json_extract(data, '$.kind') = 'verse'
                and coalesce(kjv_lo, canon_lo) <= ? and coalesce(kjv_hi, canon_hi) > ?
              order by seq limit 20`,
            [textFrom, x.hi, x.lo],
          )
        : [];
      const first = verses[0];
      const text = verses.map((v) => (JSON.parse(v.data) as Passage).text).join(' ');
      cross_references.push({
        ...rangeRef(x.lo, x.hi),
        votes: x.votes,
        text: first ? text.slice(0, 400) : null,
        edition_id: first ? textFrom : null,
        section_id: first?.section_id ?? null,
        passage_id: first?.id ?? null,
      });
    }
    return {
      label: formatReference(parsed),
      editions,
      discussed: [],
      cross_references,
      offline: true,
    };
  }

  /**
   * Word study from this device: the downloaded lexicon entry, and the uses
   * in downloaded Bibles that mark Strong's numbers (found in their markup).
   */
  async word(strong: string, editionId?: string | null): Promise<WordStudy | null> {
    const [lex] = await this.db.query<{ data: string }>(
      'select data from study_lexicon where strong = ?',
      [strong],
    );
    const entry = lex ? (JSON.parse(lex.data) as LexiconEntry) : null;
    const rows = await this.db.query<{
      edition_id: string;
      edition: string;
      id: string;
      section_id: string;
      passage_key: string;
      data: string;
    }>(
      `select p.edition_id, e.edition, p.id, p.section_id, p.passage_key, p.data
         from offline_passage p join offline_edition e on e.id = p.edition_id
        where instr(json_extract(p.data, '$.markup'), ?) > 0
        order by p.edition_id, p.seq`,
      [strong],
    );
    type Use = {
      id: string;
      section_id: string;
      passage_key: string;
      p: Passage;
      spans: [number, number][];
    };
    const byEdition = new Map<string, { edition: Edition; uses: Use[]; n: number }>();
    for (const r of rows) {
      const p = JSON.parse(r.data) as Passage;
      const spans = p.markup
        .filter((m) => m.type === 'word' && (m.attrs?.strong ?? '').split(/\s+/).includes(strong))
        .map((m) => [m.start, m.end] as [number, number]);
      if (spans.length === 0) continue;
      let ed = byEdition.get(r.edition_id);
      if (!ed) {
        ed = { edition: JSON.parse(r.edition) as Edition, uses: [], n: 0 };
        byEdition.set(r.edition_id, ed);
      }
      ed.uses.push({ id: r.id, section_id: r.section_id, passage_key: r.passage_key, p, spans });
      ed.n += spans.length;
    }
    const editions = [...byEdition.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .map(([edition_id, e]) => ({
        edition_id,
        abbreviation: e.edition.abbreviation,
        title: e.edition.title,
        count: e.n,
      }));
    const chosen = editions.find((e) => e.edition_id === editionId) ?? editions[0];
    if (!entry && !chosen) return null;
    const uses = chosen ? (byEdition.get(chosen.edition_id)?.uses ?? []) : [];
    const renderings = new Map<string, number>();
    for (const u of uses)
      for (const [a, b] of u.spans) {
        const form = [...u.p.text]
          .slice(a, b)
          .join('')
          .toLowerCase()
          .replace(/[^\p{L}\p{M}' -]/gu, '')
          .trim();
        if (form) renderings.set(form, (renderings.get(form) ?? 0) + 1);
      }
    return {
      strong,
      entry,
      edition: chosen
        ? { edition_id: chosen.edition_id, abbreviation: chosen.abbreviation, title: chosen.title }
        : null,
      editions,
      count: chosen?.count ?? 0,
      renderings: [...renderings]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 12)
        .map(([text, count]) => ({ text, count })),
      occurrences: uses.slice(0, 300).map((u) => {
        const ref = u.p.canon_ref ? parseReference(u.p.canon_ref) : null;
        return {
          passage_id: u.id,
          section_id: u.section_id,
          passage_key: u.passage_key,
          label: ref ? formatReference(ref) : u.passage_key,
          text: u.p.text,
          spans: u.spans,
        };
      }),
      offline: true,
    };
  }

  /**
   * Search downloaded editions: every word must appear (as the start of a
   * word, so "love" finds "loved"), ignoring accents and case.
   */
  async search(
    query: string,
    editionId?: string,
    limit = 50,
  ): Promise<{ hits: SearchHit[]; counts: Record<string, number> }> {
    const terms = searchTerms(query);
    if (terms.length === 0) return { hits: [], counts: {} };
    const match = terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' AND ');
    const scope = editionId ? 'and edition_id = ?' : '';
    const params = editionId ? [match, editionId] : [match];
    const counts: Record<string, number> = {};
    for (const r of await this.db.query<{ edition_id: string; n: number }>(
      `select edition_id, count(*) as n from offline_fts where offline_fts match ? ${scope}
        group by edition_id`,
      params,
    ))
      counts[r.edition_id] = r.n;
    const rows = await this.db.query<{
      passage_id: string;
      edition_id: string;
      data: string;
      section_id: string;
      passage_key: string;
      section: string | null;
      parent: string | null;
      edition: string;
    }>(
      `select f.passage_id, f.edition_id, p.data, p.section_id, p.passage_key,
              s.data as section, ps.data as parent, e.edition
         from offline_fts f
         join offline_passage p on p.id = f.passage_id
         join offline_edition e on e.id = f.edition_id
         left join offline_section s on s.id = p.section_id
         left join offline_section ps on ps.id = json_extract(s.data, '$.parent_id')
        where offline_fts match ? ${scope.replace('edition_id', 'f.edition_id')}
        order by rank limit ?`,
      [...params, limit],
    );
    const hits: SearchHit[] = rows.map((r) => {
      const passage = JSON.parse(r.data) as Passage;
      const section = r.section ? (JSON.parse(r.section) as Section) : null;
      const parent = r.parent ? (JSON.parse(r.parent) as Section) : null;
      const edition = JSON.parse(r.edition) as Edition;
      return {
        id: r.passage_id,
        edition_id: r.edition_id,
        section_id: r.section_id,
        passage_key: r.passage_key,
        kind: passage.kind,
        abbreviation: edition.abbreviation,
        edition_title: edition.title,
        section_label: section ? (section.label ?? section.title) : null,
        section_ref: section?.canon_ref ?? null,
        parent_label: parent?.label ?? null,
        snippet: snippet(passage.text, terms),
      };
    });
    return { hits, counts };
  }
}

/**
 * Up to ~30 words around the first match, with matched words in «…» (the
 * server's ts_headline markers). A word matches when its folded form starts
 * with a folded search term.
 */
export function snippet(text: string, terms: string[], words = 30): string {
  const tokens = text.split(/(\s+)/);
  const isMatch = (w: string) => {
    const f = foldForSearch(w).replace(/[^\p{L}\p{N}]/gu, '');
    return f !== '' && terms.some((t) => f.startsWith(t));
  };
  const wordIdx = tokens.map((t, i) => (/\S/.test(t) ? i : -1)).filter((i) => i >= 0);
  const first = wordIdx.findIndex((i) => isMatch(tokens[i] as string));
  const startWord = Math.max(0, Math.max(0, first) - Math.floor(words / 3));
  const shown = wordIdx.slice(startWord, startWord + words);
  const out = shown
    .map((i) => {
      const t = tokens[i] as string;
      return isMatch(t) ? `«${t}»` : t;
    })
    .join(' ');
  return `${startWord > 0 ? '… ' : ''}${out}${startWord + words < wordIdx.length ? ' …' : ''}`;
}
