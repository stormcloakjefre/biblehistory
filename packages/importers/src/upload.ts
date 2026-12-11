/**
 * Personal uploads (architecture §4.6): born-digital books and papers a user
 * adds to their own private shelf. Each format becomes the same neutral shape
 * as every other importer (model.ts), so uploads get the same reader,
 * highlights, search and offline downloads.
 *
 *   - Plain text: paragraphs at blank lines, in parts of 100 paragraphs.
 *   - HTML: headings become chapters (the HTML importer in gutenberg.ts).
 *   - EPUB: the spine's documents in reading order, then as HTML. A book
 *     with DRM (encrypted content) is refused; the app never removes DRM.
 *   - PDF with a text layer: lines rebuilt from the text layer, running
 *     headers, footers and page numbers dropped, hyphenation at line ends
 *     repaired, paragraphs split at gaps, printed page labels kept, and
 *     chapters from the PDF's outline (else every 20 pages). A PDF with no
 *     text layer (a scan) is refused for now: OCR comes later (Phase 3).
 */
import { codePointLength } from '@rlw/core';
import { strFromU8, unzipSync } from 'fflate';
import { parseGutenbergHtml } from './gutenberg.ts';
import type { ImportedEdition, ImportedPassage, ImportedSection, LineBox } from './model.ts';
import { TextBuilder } from './text-builder.ts';

export type UploadFormat = 'text' | 'html' | 'epub' | 'pdf_text';

/** A problem with the file itself, explained in words the uploader can act on. */
export class UploadError extends Error {}
/** A PDF with no text layer: a scan, to be read by text recognition (3.2). */
export class NeedsOcr extends UploadError {}

export interface ParsedUpload extends ImportedEdition {
  /** A title found in the file (HTML <title>, EPUB metadata, PDF info), if any. */
  title: string | null;
  author: string | null;
}

/** What a file is, from its first bytes and then its name. */
export function sniffFormat(bytes: Uint8Array, filename: string): UploadFormat | null {
  const head = strFromU8(bytes.slice(0, 64), true);
  if (head.startsWith('%PDF-')) return 'pdf_text';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // A zip: an EPUB names itself in its first entry ("mimetype").
    if (head.includes('mimetypeapplication/epub+zip')) return 'epub';
    if (/\.epub$/i.test(filename)) return 'epub';
    return null;
  }
  if (/\.(x?html?|xht)$/i.test(filename)) return 'html';
  if (/\.(txt|text|md|markdown)$/i.test(filename)) return 'text';
  return null;
}

export async function parseUpload(bytes: Uint8Array, format: UploadFormat): Promise<ParsedUpload> {
  switch (format) {
    case 'text':
      return parsePlainText(decodeText(bytes));
    case 'html':
      return parseHtml(decodeText(bytes));
    case 'epub':
      return parseEpub(bytes);
    case 'pdf_text':
      return parsePdf(bytes);
  }
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    // Older files are often Windows-1252.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// --------------------------------------------------------------- plain text
const PART = 100;

export function parsePlainText(text: string): ParsedUpload {
  const paras = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const out = empty();
  let section = '';
  for (const [i, p] of paras.entries()) {
    if (i % PART === 0) {
      section = `part${i / PART + 1}`;
      out.sections.push(sectionOf(section, paras.length > PART ? `Part ${i / PART + 1}` : 'Text'));
    }
    const b = new TextBuilder();
    b.append(p);
    pushPassage(out, b, section, `${section}.p${(i % PART) + 1}`, 'paragraph', null, null, []);
  }
  if (out.passages.length === 0) throw new UploadError('This file has no text.');
  return out;
}

// --------------------------------------------------------------------- HTML
export function parseHtml(html: string): ParsedUpload {
  const parsed = parseGutenbergHtml(html);
  const title =
    parsed.title ??
    /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ??
    null;
  if (parsed.passages.length === 0) throw new UploadError('This file has no text.');
  // The HTML importer names text before the first chapter "Front matter";
  // for a short paper with no headings, that is just the text.
  if (parsed.sections.length === 1 && parsed.sections[0]) parsed.sections[0].title = 'Text';
  return { ...parsed, title: title || null, author: null };
}

// --------------------------------------------------------------------- EPUB
export function parseEpub(bytes: Uint8Array): ParsedUpload {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new UploadError('This EPUB could not be opened. Is the file complete?');
  }
  // DRM: encrypted content (not just the obfuscated fonts EPUB allows).
  const encryption = files['META-INF/encryption.xml'];
  if (encryption) {
    const xml = strFromU8(encryption);
    const algorithms = [...xml.matchAll(/Algorithm="([^"]+)"/g)].map((m) => m[1] as string);
    const fontsOnly = algorithms.every(
      (a) => /obfuscation|font/i.test(a) || a === 'http://www.idpf.org/2008/embedding',
    );
    if (!fontsOnly || files['META-INF/rights.xml'])
      throw new UploadError(
        'This EPUB is protected by DRM, so it cannot be imported. The app does not remove DRM.',
      );
  }
  const container = files['META-INF/container.xml'];
  const opfPath = container && /full-path="([^"]+)"/.exec(strFromU8(container))?.[1];
  const opfBytes = opfPath ? files[opfPath] : undefined;
  if (!opfPath || !opfBytes) throw new UploadError('This EPUB has no package file (content.opf).');
  const opf = strFromU8(opfBytes);
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const manifest = new Map<string, string>();
  for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
    const tag = m[0];
    const id = /\bid="([^"]+)"/.exec(tag)?.[1];
    const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
    if (id && href) manifest.set(id, href);
  }
  const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"[^>]*>/g)]
    .filter((m) => !/linear="no"/.test(m[0]))
    .map((m) => m[1] as string);

  const bodies: string[] = [];
  for (const idref of spine) {
    const href = manifest.get(idref);
    if (!href) continue;
    const path = resolvePath(base, decodeURIComponent(href.split('#')[0] as string));
    const doc = files[path];
    if (!doc) continue;
    const xhtml = strFromU8(doc);
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(xhtml)?.[1];
    if (body) bodies.push(`<div class="epub-doc">${body}</div>`);
  }
  if (bodies.length === 0) throw new UploadError('This EPUB has no readable chapters.');
  const parsed = parseGutenbergHtml(`<html><body>${bodies.join('\n')}</body></html>`);
  if (parsed.passages.length === 0) throw new UploadError('This EPUB has no text.');
  const meta = (tag: string) =>
    new RegExp(`<dc:${tag}[^>]*>([^<]*)</dc:${tag}>`, 'i')
      .exec(opf)?.[1]
      ?.replace(/\s+/g, ' ')
      .trim() || null;
  return { ...parsed, title: meta('title'), author: meta('creator') };
}

function resolvePath(base: string, href: string): string {
  const parts = (base + href).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

// ---------------------------------------------------------------------- PDF
interface Line {
  text: string;
  x: number;
  y: number;
  right: number;
  size: number;
  /** Where runs of the text start: [code-point offset in `text`, x]. */
  stops?: [number, number][];
  /** Text recognition's confidence for the line, 0–1 (scans only). */
  conf?: number;
}
interface PdfPage {
  lines: Line[];
  height: number;
  width: number;
}

const PAGES_PER_PART = 20;
/** Text layers this short across the whole file mean a scan with no text. */
const MIN_CHARS_PER_PAGE = 20;

/** For scanned books in the catalogue: where the text starts, and how chapters are marked. */
export interface PdfBookOptions {
  /** Pages before this index (cover, library stamps, scanner noise) are left out. */
  textFrom?: number;
  /** Pages from this index on (back cover, scanner noise) are left out. */
  textTo?: number;
  /** A line that starts a chapter, e.g. /^CHAPTER\b/. A chapter can start mid-page. */
  chapter?: RegExp;
  /**
   * The chapters' titles in order, checked by hand against the scan (text
   * recognition misreads headings). Their number must match what `chapter` finds.
   */
  titles?: string[];
}

export async function parsePdf(bytes: Uint8Array, book?: PdfBookOptions): Promise<ParsedUpload> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (err) {
    if ((err as { name?: string }).name === 'PasswordException')
      throw new UploadError('This PDF needs a password to open, so it cannot be imported.');
    throw new UploadError('This PDF could not be read. Is the file complete?');
  }
  try {
    const pages: PdfPage[] = [];
    let chars = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const view = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const lines = toLines(
        content.items.flatMap((it) =>
          'str' in it && it.str !== ''
            ? [
                {
                  str: it.str,
                  x: it.transform[4] as number,
                  y: view.height - (it.transform[5] as number),
                  w: it.width,
                  size: Math.hypot(it.transform[2] as number, it.transform[3] as number),
                  eol: it.hasEOL,
                },
              ]
            : [],
        ),
      );
      chars += lines.reduce((n2, l) => n2 + l.text.length, 0);
      pages.push({ lines, height: view.height, width: view.width });
      page.cleanup();
    }
    if (chars < MIN_CHARS_PER_PAGE * Math.max(1, Math.min(doc.numPages, 5)))
      throw new NeedsOcr('This PDF has no text layer (it is a scan): it needs text recognition.');

    const labels = ((await doc.getPageLabels()) ?? []).map((l) => l?.trim() || null);
    const pageLabels = pages.map((_, i) => labels[i] ?? String(i + 1));
    const outline = await outlineStarts(doc);
    const info = (await doc.getMetadata().catch(() => null))?.info as
      | { Title?: string; Author?: string }
      | undefined;
    const parsed = buildPdfEdition(pages, pageLabels, outline, book);
    return {
      ...parsed,
      title: info?.Title?.trim() || null,
      author: info?.Author?.trim() || null,
    };
  } finally {
    await task.destroy();
  }
}

/** Text items to lines, top to bottom (y grows downwards here). */
function toLines(
  items: { str: string; x: number; y: number; w: number; size: number; eol: boolean }[],
): Line[] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: (Line & { items: typeof items })[] = [];
  for (const it of sorted) {
    const tol = Math.max(2, it.size * 0.4);
    const line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (line) line.items.push(it);
    else lines.push({ text: '', x: it.x, y: it.y, right: it.x + it.w, size: it.size, items: [it] });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    let text = '';
    let end = -Infinity;
    const stops: [number, number][] = [];
    for (const it of l.items) {
      // A gap wider than a fraction of the font size is a space the PDF left out.
      if (text && !/\s$/.test(text) && !/^\s/.test(it.str) && it.x - end > it.size * 0.15)
        text += ' ';
      let str = it.str.replace(/\s+/g, ' ');
      if (str.startsWith(' ') && (text === '' || text.endsWith(' '))) str = str.slice(1);
      if (str) stops.push([codePointLength(text), it.x]);
      text += str;
      end = it.x + it.w;
    }
    // Only a trailing space can remain to trim (leading ones were never added).
    l.text = text.trimEnd();
    l.stops = stops.filter(([c]) => c < codePointLength(l.text));
    l.x = l.items[0]?.x ?? l.x;
    l.right = end;
    // A run starting at the line's start adds nothing.
    if (l.stops.length <= 1) delete l.stops;
    l.size = median(l.items.map((i) => i.size));
  }
  return lines
    .filter((l) => l.text !== '')
    .sort((a, b) => a.y - b.y)
    .map(({ items: _items, ...l }) => l);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] as number) : 0;
};

/** The outline's top-level entries and the page each starts on. */
async function outlineStarts(doc: {
  getOutline(): Promise<{ title: string; dest: unknown }[] | null>;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
}): Promise<{ title: string; page: number }[]> {
  const outline = await doc.getOutline().catch(() => null);
  if (!outline) return [];
  const out: { title: string; page: number }[] = [];
  for (const item of outline) {
    try {
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
      if (!Array.isArray(dest) || !dest[0]) continue;
      const page =
        typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0] as object);
      out.push({ title: item.title.replace(/\s+/g, ' ').trim(), page });
    } catch {
      // An entry pointing nowhere is left out.
    }
  }
  return out.sort((a, b) => a.page - b.page);
}

/** "Page 12", "12", "xii", "- 12 -": a page number on its own. */
const PAGE_NUMBER = /^[-–—\s]*(page\s*)?([0-9]{1,4}|[ivxlcdm]{1,7})[-–—\s]*$/i;
const shape = (t: string) =>
  t
    .toLowerCase()
    .replace(/[0-9]+/g, '#')
    .replace(/\s+/g, ' ');

export function buildPdfEdition(
  pages: PdfPage[],
  pageLabels: string[],
  outline: { title: string; page: number }[],
  book: PdfBookOptions = {},
): ImportedEdition {
  const from = book.textFrom ?? 0;
  const to = book.textTo ?? pages.length;
  if (from > 0 || to < pages.length)
    pages = pages.map((p, i) => (i < from || i >= to ? { ...p, lines: [] } : p));
  // Running headers and footers: the same line shape near the top or bottom
  // of many pages. Bare page numbers there go too.
  // Only a page's first and last line (or the two outermost, for a bare page
  // number beside a header), and only short ones: a running header is a line,
  // never a paragraph.
  const edgeCounts = new Map<string, number>();
  /** A short line led or ended by a number: a running head with its page number. */
  const numbered = (s: string) => s.length <= 60 && /^#( |$)| #$/.test(s);
  const isEdge = (l: Line, p: PdfPage) => {
    const i = p.lines.indexOf(l);
    const last = p.lines.length - 1;
    const outermost =
      i === 0 ||
      i === last ||
      ((i === 1 || i === last - 1) && (PAGE_NUMBER.test(l.text) || numbered(shape(l.text))));
    return outermost && l.text.length <= 100;
  };
  // In the top or bottom tenth of the page; a scan's margins can push a
  // running head further in, so one that carries a page number may be anywhere.
  const inBand = (l: Line, p: PdfPage) => l.y < p.height * 0.1 || l.y > p.height * 0.9;
  for (const p of pages) {
    const seen = new Set<string>();
    for (const l of p.lines)
      if (isEdge(l, p) && (inBand(l, p) || numbered(shape(l.text)))) seen.add(shape(l.text));
    for (const s of seen) edgeCounts.set(s, (edgeCounts.get(s) ?? 0) + 1);
  }
  // A running head with its page number changes with each chapter, so a few
  // pages sharing it is enough; one without must be on many pages.
  const repeated = (s: string) =>
    pages.length >= 3 &&
    (edgeCounts.get(s) ?? 0) >= (numbered(s) ? 3 : Math.max(3, pages.length * 0.3));
  const header = (l: Line, p: PdfPage) => {
    // "CHAPTER 3" at the top of a page has the shape of a running head.
    if (!isEdge(l, p) || book.chapter?.test(l.text)) return false;
    const s = shape(l.text);
    if (inBand(l, p)) return repeated(s) || PAGE_NUMBER.test(l.text);
    return numbered(s) && repeated(s);
  };
  const body = pages.map((p) => p.lines.filter((l) => !header(l, p)));
  const marks = book.chapter ? chapterStarts(body, book.chapter) : [];
  if (book.titles && book.titles.length !== marks.length)
    throw new UploadError(
      `Expected ${book.titles.length} chapters, found ${marks.length}: ${marks.map((m) => m.title).join(' / ')}`,
    );
  if (marks.length > 0)
    outline = [
      ...(marks[0]?.page === 0 && marks[0].line === 0 ? [] : [{ title: 'Front matter', page: 0 }]),
      ...marks.map((m, i) => ({ title: book.titles?.[i] ?? m.title, page: m.page })),
    ];
  /** Section index where a chapter mark sits: `${page}:${line}`. */
  const markAt = new Map(
    marks.map((m, i) => [`${m.page}:${m.line}`, i + outline.length - marks.length]),
  );
  /** The chapter's title line, just after its mark: a heading of its own. */
  const titleAt = new Set(marks.filter((m) => m.titled).map((m) => `${m.page}:${m.line + 1}`));

  const bodySize = median(body.flat().map((l) => l.size)) || 10;
  const out = empty();
  out.pages = pageLabels;
  out.pageSizes = pages.map((p) => [round(p.width), round(p.height)]);

  // Sections: the outline, else parts of PAGES_PER_PART pages.
  const starts =
    outline.length > 0
      ? outline.filter((o, i) => o.page < pages.length && (i === 0 || o.page >= 0))
      : Array.from({ length: Math.ceil(pages.length / PAGES_PER_PART) }, (_, i) => ({
          title: `Pages ${pageLabels[i * PAGES_PER_PART]}–${
            pageLabels[Math.min(pages.length, (i + 1) * PAGES_PER_PART) - 1]
          }`,
          page: i * PAGES_PER_PART,
        }));
  if (starts.length === 0 || (starts[0] as { page: number }).page > 0)
    starts.unshift({ title: outline.length ? 'Front matter' : 'Text', page: 0 });
  const sectionAt = (page: number) => {
    let k = 0;
    for (const [i, s] of starts.entries()) if (s.page <= page) k = i;
    return `s${k}`;
  };
  for (const [i, s] of starts.entries()) out.sections.push(sectionOf(`s${i}`, s.title || null));

  /** The paragraph being built: its text, and where page breaks fall in it. */
  let acc: {
    text: string;
    breaks: { offset: number; page_index: number }[];
    boxes: LineBox[];
    /** Confidence × characters, and characters, of recognised lines. */
    conf: number;
    confChars: number;
  } | null = null;
  let kind: ImportedPassage['kind'] = 'paragraph';
  let startPage = 0;
  let lastPage = 0;
  let section = 's0';
  let prev: Line | null = null;
  let count = 0;
  const flush = () => {
    if (acc?.text.trim()) {
      const b = new TextBuilder();
      b.append(acc.text);
      count++;
      pushPassage(
        out,
        b,
        section,
        `${section}.p${count}`,
        kind,
        startPage,
        lastPage,
        acc.breaks,
        acc.boxes,
        acc.confChars > 0 ? acc.conf / acc.confChars : undefined,
      );
    }
    acc = null;
    prev = null;
  };
  const ENDS_SENTENCE = /[.!?:"”’)\]]$/;

  for (const [pi, lines] of body.entries()) {
    const nextSection = marks.length > 0 ? section : sectionAt(pi);
    if (nextSection !== section) {
      flush();
      section = nextSection;
      count = 0;
    }
    const gaps = lines
      .slice(1)
      .map((l, i) => l.y - (lines[i] as Line).y)
      .filter((g) => g > 0);
    const lineGap = median(gaps);
    const leftEdge = Math.min(...lines.map((l) => l.x));
    const rightEdge = Math.max(...lines.map((l) => l.right));
    for (const [li, l] of lines.entries()) {
      const mark = markAt.get(`${pi}:${li}`);
      if (mark !== undefined) {
        flush();
        section = `s${mark}`;
        count = 0;
      }
      const heading =
        mark !== undefined ||
        titleAt.has(`${pi}:${li}`) ||
        (l.size >= bodySize * 1.25 && l.text.length < 150);
      const lineKind: ImportedPassage['kind'] = heading ? 'heading' : 'paragraph';
      const p = prev as Line | null;
      let newPara = acc === null || lineKind !== kind;
      if (!newPara && p && li > 0) {
        const gap = l.y - p.y;
        const shortPrev = p.right < rightEdge - Math.max(40, (rightEdge - leftEdge) * 0.15);
        const indented = l.x > leftEdge + bodySize * 0.8;
        newPara =
          (lineGap > 0 && gap > lineGap * 1.45) ||
          (kind === 'heading' && gap > l.size * 1.6) ||
          ((shortPrev || indented) && kind !== 'heading' && ENDS_SENTENCE.test(p.text));
      }
      // A sentence that ended at the foot of the last page.
      if (!newPara && li === 0 && p && ENDS_SENTENCE.test(p.text) && /^[A-Z“"]/.test(l.text))
        newPara = true;
      if (newPara) {
        flush();
        acc = { text: '', breaks: [], boxes: [], conf: 0, confChars: 0 };
        kind = lineKind;
        startPage = pi;
      }
      const a = acc as unknown as {
        text: string;
        breaks: { offset: number; page_index: number }[];
        boxes: LineBox[];
        conf: number;
        confChars: number;
      };
      const line = l.text.normalize('NFC');
      if (l.conf !== undefined) {
        a.conf += l.conf * line.length;
        a.confChars += line.length;
      }
      // Scans mark a broken word with "¬" or a soft hyphen as well as "-".
      if (/\p{L}[-¬\u00ad]$/u.test(a.text) && /^\p{Ll}/u.test(line)) {
        a.text = a.text.slice(0, -1); // a word broken at the line's end, joined back
        const last = a.boxes.at(-1);
        if (last) last.end = Math.min(last.end, codePointLength(a.text));
      } else if (a.text !== '') {
        a.text += ' ';
      }
      if (a.text !== '' && li === 0 && pi !== startPage)
        a.breaks.push({ offset: codePointLength(a.text), page_index: pi });
      const from = codePointLength(a.text);
      a.text += line;
      // The line's box: from the baseline up most of a font size, down a little.
      a.boxes.push({
        page_index: pi,
        start: from,
        end: codePointLength(a.text),
        bbox: [round(l.x), round(l.y - l.size * 0.85), round(l.right - l.x), round(l.size * 1.1)],
        ...(l.stops ? { stops: l.stops.map(([c, x]) => [c, round(x)] as [number, number]) } : {}),
      });
      lastPage = pi;
      prev = l;
    }
  }
  flush();

  const used = new Set(out.passages.map((p) => p.sectionKey));
  out.sections = out.sections.filter((s) => used.has(s.key));
  if (out.passages.length === 0) throw new UploadError('No text was found in this PDF.');
  return out;
}

/** Chapters of a scanned book: each line matching `marker`, titled by the line after it. */
function chapterStarts(
  body: Line[][],
  marker: RegExp,
): { title: string; page: number; line: number; titled: boolean }[] {
  const out: { title: string; page: number; line: number; titled: boolean }[] = [];
  for (const [page, lines] of body.entries())
    for (const [line, l] of lines.entries()) {
      if (!marker.test(l.text) || l.text.length > 40) continue;
      const next = lines[line + 1]?.text ?? '';
      const titled = /^[^a-z]{3,80}$/.test(next);
      const title = titled ? `${l.text} ${next}` : l.text;
      out.push({
        title: title
          .replace(/[.,]+$/, '')
          .replace(/\s+/g, ' ')
          .trim(),
        page,
        line,
        titled,
      });
    }
  return out;
}

// ---------------------------------------------------------------------- OCR
/**
 * What the ingestion worker read from a scan (workers/ingest, 3.2): for each
 * page, its size in PDF points, printed label, mean confidence and lines with
 * their boxes (points from the top left), the start of each word, and the
 * line's confidence. Read into passages exactly like a born-digital PDF.
 */
export interface OcrResult {
  engine: string;
  language: string;
  title?: string | null;
  author?: string | null;
  outline?: { title: string; page: number }[];
  pages: {
    width: number;
    height: number;
    label?: string | null;
    confidence: number | null;
    lines: {
      text: string;
      x: number;
      y: number;
      right: number;
      size: number;
      conf: number;
      stops?: [number, number][];
    }[];
  }[];
}

export function buildOcrEdition(r: OcrResult): ParsedUpload {
  if (!Array.isArray(r.pages) || r.pages.length === 0)
    throw new UploadError('Text recognition found no pages in this file.');
  const pages: PdfPage[] = r.pages.map((p) => ({
    width: p.width,
    height: p.height,
    lines: p.lines
      .filter((l) => l.text.trim() !== '')
      .map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })),
  }));
  if (pages.every((p) => p.lines.length === 0))
    throw new UploadError(
      'Text recognition found no text in this file. Is it blank, or a picture?',
    );
  const labels = r.pages.map((p, i) => p.label?.trim() || String(i + 1));
  const ed = buildPdfEdition(pages, labels, r.outline ?? []);
  return {
    ...ed,
    pageConfidence: r.pages.map((p) => p.confidence),
    title: r.title?.trim() || null,
    author: r.author?.trim() || null,
  };
}

// ------------------------------------------------------------------ helpers
const round = (n: number) => Math.round(n * 10) / 10;

function empty(): ParsedUpload {
  return { sections: [], passages: [], pages: [], warnings: [], title: null, author: null };
}

function sectionOf(key: string, title: string | null): ImportedSection {
  return {
    key,
    parentKey: null,
    kind: 'chapter-like',
    label: null,
    title: title?.slice(0, 200) ?? null,
    canonRef: null,
  };
}

function pushPassage(
  out: ImportedEdition,
  b: TextBuilder,
  section: string,
  key: string,
  kind: ImportedPassage['kind'],
  pageStart: number | null,
  pageEnd: number | null,
  pageBreaks: { offset: number; page_index: number }[],
  geometry?: LineBox[],
  ocrConfidence?: number,
) {
  const { text, markup } = b.finish();
  if (text === '') return;
  out.passages.push({
    key,
    sectionKey: section,
    kind,
    text,
    markup,
    canonRef: null,
    canon: null,
    pageStart,
    pageEnd,
    pageBreaks: pageBreaks.filter((x) => x.offset > 0 && x.offset < text.length),
    ...(geometry?.length ? { geometry } : {}),
    ...(ocrConfidence !== undefined
      ? { ocrConfidence: Math.round(ocrConfidence * 1000) / 1000 }
      : {}),
  });
}
