/**
 * Bible references typed by a person: "Jn 3:5", "1 Cor 13", "ii kings 2.11",
 * "Ps 23:1-4", "Song 2". Book names resolve by full name, OSIS or USFM code,
 * a common abbreviation, or an unambiguous prefix ("Deut", "Rev").
 */
import { fromBibleOrd } from './bible.ts';
import { BIBLE_BOOKS, type BibleBook, bookByNum } from './books.ts';

export interface ParsedRef {
  book: BibleBook;
  chapter: number;
  verse: number | null;
  verseEnd: number | null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/^(iii|ii|i)(?=\s|\.)/, (r) => String(r.length))
    .replace(
      /^(first|second|third)\s/,
      (w) => `${['first', 'second', 'third'].indexOf(w.trim()) + 1}`,
    )
    .replace(/[\s.]/g, '');

/** Abbreviations that a prefix alone would get wrong or find ambiguous. */
const ALIASES: Record<string, string> = {
  jn: 'John',
  jhn: 'John',
  jo: 'John',
  mk: 'Mark',
  mr: 'Mark',
  mt: 'Matt',
  lk: 'Luke',
  jg: 'Judg',
  jdg: 'Judg',
  jdgs: 'Judg',
  jb: 'Job',
  jl: 'Joel',
  jon: 'Jonah',
  jnh: 'Jonah',
  ps: 'Ps',
  psa: 'Ps',
  pss: 'Ps',
  psalm: 'Ps',
  pr: 'Prov',
  prv: 'Prov',
  so: 'Song',
  sos: 'Song',
  song: 'Song',
  songofsongs: 'Song',
  songofsolomon: 'Song',
  cant: 'Song',
  canticles: 'Song',
  ec: 'Eccl',
  qoh: 'Eccl',
  ez: 'Ezek',
  ezk: 'Ezek',
  am: 'Amos',
  ob: 'Obad',
  mi: 'Mic',
  na: 'Nah',
  hb: 'Hab',
  zp: 'Zeph',
  hg: 'Hag',
  zc: 'Zech',
  ml: 'Mal',
  ph: 'Phil',
  php: 'Phil',
  phm: 'Phlm',
  philem: 'Phlm',
  jas: 'Jas',
  jm: 'Jas',
  ti: 'Titus',
  tit: 'Titus',
  re: 'Rev',
  rv: 'Rev',
  revelations: 'Rev',
  apocalypse: 'Rev',
  ac: 'Acts',
  ro: 'Rom',
  rm: 'Rom',
  ga: 'Gal',
  ep: 'Eph',
  col: 'Col',
  heb: 'Heb',
  ge: 'Gen',
  gn: 'Gen',
  ex: 'Exod',
  le: 'Lev',
  lv: 'Lev',
  nu: 'Num',
  nm: 'Num',
  dt: 'Deut',
  jos: 'Josh',
  ru: 'Ruth',
  ne: 'Neh',
  es: 'Esth',
  la: 'Lam',
  da: 'Dan',
  dn: 'Dan',
  ho: 'Hos',
  is: 'Isa',
  je: 'Jer',
  sir: 'Sir',
  ecclus: 'Sir',
  ecclesiasticus: 'Sir',
  wis: 'Wis',
  tob: 'Tob',
  jdt: 'Jdt',
  bar: 'Bar',
  '1sa': '1Sam',
  '2sa': '2Sam',
  '1ki': '1Kgs',
  '2ki': '2Kgs',
  '1kg': '1Kgs',
  '2kg': '2Kgs',
  '1ch': '1Chr',
  '2ch': '2Chr',
  '1co': '1Cor',
  '2co': '2Cor',
  '1th': '1Thess',
  '2th': '2Thess',
  '1ti': '1Tim',
  '2ti': '2Tim',
  '1pe': '1Pet',
  '2pe': '2Pet',
  '1pt': '1Pet',
  '2pt': '2Pet',
  '1jn': '1John',
  '2jn': '2John',
  '3jn': '3John',
  '1jo': '1John',
  '2jo': '2John',
  '3jo': '3John',
  '1mac': '1Macc',
  '2mac': '2Macc',
};

const names = BIBLE_BOOKS.map((b) => ({ b, keys: [norm(b.name), norm(b.osis), norm(b.usfm)] }));

export function findBook(input: string): BibleBook | undefined {
  const n = norm(input);
  if (!n) return undefined;
  const alias = ALIASES[n];
  if (alias) return BIBLE_BOOKS.find((b) => b.osis === alias);
  const exact = names.find(({ keys }) => keys.includes(n));
  if (exact) return exact.b;
  if (n.length < 2) return undefined;
  const hits = names.filter(({ keys }) => keys.some((k) => k.startsWith(n)));
  return hits.length === 1 ? hits[0]?.b : undefined;
}

/** null when the text is not a reference (it may be a search instead). */
export function parseReference(input: string): ParsedRef | null {
  const m =
    /^\s*((?:[1-3]|i{1,3})?\s*[^\d\s:.,][^\d:,]*?)\.?\s*(\d+)(?:\s*[:.,]\s*(\d+)[a-z]?(?:\s*[-–]\s*(\d+))?)?\s*$/i.exec(
      input,
    );
  if (!m) return null;
  const book = findBook(m[1] as string);
  if (!book) return null;
  const verse = m[3] ? Number(m[3]) : null;
  const end = m[4] ? Number(m[4]) : null;
  return {
    book,
    chapter: Number(m[2]),
    verse,
    verseEnd: end !== null && verse !== null && end > verse ? end : null,
  };
}

export const formatReference = (r: ParsedRef) =>
  `${r.book.name} ${r.chapter}${r.verse ? `:${r.verse}${r.verseEnd ? `–${r.verseEnd}` : ''}` : ''}`;

/**
 * Where an English-Bible (KJV-numbered) chapter is found in an edition that
 * numbers differently. Only whole-chapter shifts that are certain are mapped;
 * verse numbers inside Psalms with titles also differ (MT and LXX count the
 * title as verse 1), which this does not adjust: the reader lands on the
 * chapter and says so.
 */
export function mapChapter(
  book: BibleBook,
  chapter: number,
  verse: number | null,
  scheme: string | null,
): { chapter: number; verse: number | null; shifted: boolean } {
  const same = { chapter, verse, shifted: false };
  if (scheme === 'LXX' && book.osis === 'Ps') {
    // Septuagint Psalm numbering (Hebrew/English → Greek).
    let c = chapter;
    if (chapter >= 10 && chapter <= 113) c = chapter - 1;
    else if (chapter === 114 || chapter === 115) c = 113;
    else if (chapter === 116) c = verse !== null && verse >= 10 ? 115 : 114;
    else if (chapter >= 117 && chapter <= 146) c = chapter - 1;
    else if (chapter === 147) c = verse !== null && verse >= 12 ? 147 : 146;
    return c === chapter ? same : { chapter: c, verse: null, shifted: true };
  }
  if (scheme === 'MT' || scheme === 'LXX') {
    // Malachi 4 is Malachi 3:19–24 in the Hebrew Bible (and in Brenton's Septuagint).
    if (book.osis === 'Mal' && chapter === 4)
      return { chapter: 3, verse: verse === null ? 19 : verse + 18, shifted: true };
    // Joel 2:28–32 is Joel 3:1–5, and Joel 3 is Joel 4, in both.
    if (book.osis === 'Joel') {
      if (chapter === 3) return { chapter: 4, verse, shifted: true };
      if (chapter === 2 && verse !== null && verse >= 28)
        return { chapter: 3, verse: verse - 27, shifted: true };
    }
  }
  return same;
}

/**
 * A run of canonical ordinals as a label ('Proverbs 8:22–30', 'Genesis 2:4–3:1')
 * and a reference the Passage Guide can open ('Prov.8.22-30', or its first
 * verse when the run crosses a chapter).
 */
export function rangeRef(start: number, end: number): { ref: string; label: string } {
  const a = fromBibleOrd(start);
  const b = fromBibleOrd(end);
  const book = bookByNum(a.book);
  const other = bookByNum(b.book);
  if (!book || !other) return { ref: '', label: '' };
  const first = `${book.osis}.${a.chapter}.${a.verse}`;
  if (a.book === b.book && a.chapter === b.chapter)
    return {
      ref: a.verse === b.verse ? first : `${first}-${b.verse}`,
      label: formatReference({
        book,
        chapter: a.chapter,
        verse: a.verse,
        verseEnd: b.verse > a.verse ? b.verse : null,
      }),
    };
  const tail = a.book === b.book ? '' : `${other.name} `;
  return {
    ref: first,
    label: `${book.name} ${a.chapter}:${a.verse}–${tail}${b.chapter}:${b.verse}`,
  };
}
