/**
 * Footnote text for citations (architecture §6.5, milestone 2.1).
 *
 * The text is generated from what is stored, never typed: for a library
 * passage, the anchor's reference and the edition's details; for a source
 * outside the library, its bibliographic details and the locator. Version 1
 * has one house format (close to Chicago notes); later, CSL styles.
 *
 * The result is a list of runs so it can be shown as HTML, Markdown or plain
 * text with titles in italics.
 */

export interface Run {
  text: string;
  italic?: boolean;
}

export type CitationKind = 'quotation' | 'paraphrase' | 'reference';

/** A passage in the library, as the footnote needs it. */
export interface LibraryTarget {
  type: 'library';
  /** The anchor's reference as made: "John 3:16, BSB" or "NPNF1 7, Tractate 12, p. 84". */
  label: string;
  edition: {
    title: string;
    abbreviation: string | null;
    author?: string | null;
    work_kind?: string | null;
    attribution_text?: string | null;
  } | null;
}

export const SOURCE_KINDS = [
  'book',
  'chapter',
  'article',
  'web',
  'sermon',
  'lecture',
  'thesis',
  'other',
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** A source outside the library, as the writer described it. */
export interface SourceFields {
  kind: SourceKind;
  title: string;
  author?: string | null;
  editor?: string | null;
  translator?: string | null;
  container_title?: string | null;
  publisher?: string | null;
  place?: string | null;
  issued?: string | null;
  edition?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  url?: string | null;
  accessed?: string | null;
  doi?: string | null;
  isbn?: string | null;
}

export interface SourceTarget {
  type: 'source';
  source: SourceFields | null;
}

export interface CitationParts {
  kind: CitationKind;
  lead_in?: string | null;
  comment?: string | null;
  locator?: string | null;
  target: LibraryTarget | SourceTarget;
}

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** "a; b" or "a and b" names as printed, kept as typed. */
const names = (s: string | null | undefined) => clean(s).replace(/\s*;\s*/g, ', ');

/** Join runs, merging neighbours of the same style. */
function tidy(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out.at(-1);
    if (last && Boolean(last.italic) === Boolean(r.italic)) last.text += r.text;
    else out.push({ ...r });
  }
  return out;
}

function endWithPeriod(runs: Run[]): Run[] {
  const last = runs.at(-1);
  if (!last) return runs;
  if (/[.!?]["”’)]?$/.test(last.text.trimEnd())) return runs;
  return [...runs, { text: '.' }];
}

function libraryRuns(t: LibraryTarget): Run[] {
  const e = t.edition;
  const label = clean(t.label);
  if (!e) return [{ text: label || 'A text no longer in your library' }];
  const short = e.abbreviation ?? e.title;
  // Scripture: "John 3:16, BSB" → "John 3:16 (BSB)".
  if (e.work_kind === 'scripture') {
    const ref = label.endsWith(`, ${short}`) ? label.slice(0, -(short.length + 2)) : label;
    return [{ text: `${ref} (${short})` }];
  }
  // Other works: the label begins with the edition's short name; print the title in full.
  const rest = label.startsWith(short) ? label.slice(short.length).replace(/^,\s*/, '') : label;
  const runs: Run[] = [];
  if (clean(e.author)) runs.push({ text: `${clean(e.author)}, ` });
  runs.push({ text: clean(e.title), italic: true });
  if (rest) runs.push({ text: `, ${rest}` });
  return runs;
}

/** "(Place: Publisher, Year)" with whatever is known. */
function imprint(s: SourceFields): string {
  const pub = [clean(s.place), clean(s.publisher)].filter(Boolean).join(': ');
  const parts = [pub, clean(s.issued)].filter(Boolean).join(', ');
  return parts ? ` (${parts})` : '';
}

function contributors(s: SourceFields): string {
  const out: string[] = [];
  if (clean(s.editor)) out.push(`ed. ${names(s.editor)}`);
  if (clean(s.translator)) out.push(`trans. ${names(s.translator)}`);
  if (clean(s.edition)) out.push(clean(s.edition));
  return out.length ? `, ${out.join(', ')}` : '';
}

function sourceRuns(s: SourceFields, locator: string): Run[] {
  const author = names(s.author);
  const title = clean(s.title) || 'Untitled';
  const container = clean(s.container_title);
  const loc = locator ? `, ${locator}` : '';
  const by = author ? `${author}, ` : '';
  const link = (r: Run[]) => {
    const doi = clean(s.doi);
    const url = clean(s.url);
    if (doi)
      r.push({ text: `, https://doi.org/${doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}` });
    else if (url) r.push({ text: `, ${url}` });
    if (url && clean(s.accessed) && !doi) r.push({ text: ` (accessed ${clean(s.accessed)})` });
    return r;
  };
  switch (s.kind) {
    case 'book':
      return link([
        { text: by },
        { text: title, italic: true },
        {
          text: `${contributors(s)}${clean(s.volume) ? `, vol. ${clean(s.volume)}` : ''}${imprint(s)}${loc}`,
        },
      ]);
    case 'chapter':
      return link([
        { text: `${by}“${title},” in ` },
        { text: container || 'an untitled book', italic: true },
        { text: `${contributors(s)}${imprint(s)}${loc}` },
      ]);
    case 'article': {
      const vol = [clean(s.volume), clean(s.issue) ? `no. ${clean(s.issue)}` : '']
        .filter(Boolean)
        .join(', ');
      const year = clean(s.issued) ? ` (${clean(s.issued)})` : '';
      const where = locator ? `: ${locator}` : clean(s.pages) ? `: ${clean(s.pages)}` : '';
      return link([
        { text: `${by}“${title},” ` },
        { text: container || 'an untitled journal', italic: true },
        { text: `${vol ? ` ${vol}` : ''}${year}${where}` },
      ]);
    }
    case 'web':
      return link([
        { text: `${by}“${title}”` },
        { text: container ? `, ${container}` : '' },
        { text: clean(s.issued) ? `, ${clean(s.issued)}` : '' },
        { text: loc },
      ]);
    case 'sermon':
    case 'lecture':
    case 'thesis': {
      const what = [s.kind, container, clean(s.place), clean(s.publisher), clean(s.issued)]
        .filter(Boolean)
        .join(', ');
      return link([{ text: `${by}“${title}” (${what})${loc}` }]);
    }
    default:
      return link([
        { text: by },
        { text: title, italic: true },
        { text: `${container ? `, ${container}` : ''}${contributors(s)}${imprint(s)}${loc}` },
      ]);
  }
}

/** The footnote for one citation. */
export function formatCitation(c: CitationParts): Run[] {
  const lead = clean(c.lead_in);
  const runs: Run[] = [];
  if (lead) runs.push({ text: `${lead[0]?.toUpperCase()}${lead.slice(1)} ` });
  if (c.target.type === 'library') {
    runs.push(...libraryRuns(c.target));
    if (clean(c.locator)) runs.push({ text: `, ${clean(c.locator)}` });
  } else if (c.target.source) runs.push(...sourceRuns(c.target.source, clean(c.locator)));
  else runs.push({ text: 'A source that has been deleted' });
  if (clean(c.comment)) runs.push({ text: `; ${clean(c.comment)}` });
  const out = endWithPeriod(tidy(runs));
  // Open-licence texts print their short credit with the reference (§4.3).
  const credit = c.target.type === 'library' ? clean(c.target.edition?.attribution_text) : '';
  return credit ? tidy([...out, { text: ` ${credit}` }]) : out;
}

export const runsToText = (runs: Run[]) => runs.map((r) => r.text).join('');

export const runsToMarkdown = (runs: Run[]) =>
  runs
    .map((r) => {
      const t = r.text.replace(/([\\`*_[\]<>])/g, '\\$1');
      if (!r.italic || !t.trim()) return t;
      const lead = t.match(/^\s*/)?.[0] ?? '';
      const trail = t.match(/\s*$/)?.[0] ?? '';
      return `${lead}*${t.trim()}*${trail}`;
    })
    .join('');

/** A source as a CSL-JSON item, for reference managers. */
export function sourceToCsl(id: string, s: SourceFields): Record<string, unknown> {
  const type: Record<SourceKind, string> = {
    book: 'book',
    chapter: 'chapter',
    article: 'article-journal',
    web: 'webpage',
    sermon: 'speech',
    lecture: 'speech',
    thesis: 'thesis',
    other: 'document',
  };
  const people = (v: string | null | undefined) =>
    clean(v)
      ? clean(v)
          .split(/\s*;\s*/)
          .filter(Boolean)
          .map((literal) => ({ literal }))
      : undefined;
  const year = clean(s.issued).match(/\d{4}(-\d{2})?(-\d{2})?/)?.[0];
  const item: Record<string, unknown> = {
    id,
    type: type[s.kind],
    title: clean(s.title),
    author: people(s.author),
    editor: people(s.editor),
    translator: people(s.translator),
    'container-title': clean(s.container_title) || undefined,
    publisher: clean(s.publisher) || undefined,
    'publisher-place': clean(s.place) || undefined,
    issued: year ? { 'date-parts': [year.split('-').map(Number)] } : undefined,
    edition: clean(s.edition) || undefined,
    volume: clean(s.volume) || undefined,
    issue: clean(s.issue) || undefined,
    page: clean(s.pages) || undefined,
    URL: clean(s.url) || undefined,
    accessed: clean(s.accessed)
      ? { 'date-parts': [clean(s.accessed).split('-').map(Number)] }
      : undefined,
    DOI: clean(s.doi) || undefined,
    ISBN: clean(s.isbn) || undefined,
  };
  for (const k of Object.keys(item)) if (item[k] === undefined) delete item[k];
  return item;
}
