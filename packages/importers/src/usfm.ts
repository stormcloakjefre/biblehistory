/**
 * USFM (Unified Standard Format Markers) Bible importer, as published by
 * eBible.org. One passage per verse, headings as heading passages, and the
 * formatting a reader needs (paragraphs, poetry lines, translator's
 * additions, words of Jesus, the divine name, footnotes) as spans.
 * Strong's numbers on words (\\w word|strong="H7225"\\w*) are kept as 'word'
 * spans, for word study; other word-level attributes are left out.
 */
import { bibleOrd, bookByUsfm } from '@rlw/core';
import type { ImportedEdition, ImportedPassage, ImportedSection } from './model.ts';
import { TextBuilder } from './text-builder.ts';

/** Character styles kept as spans (USFM marker → span type). */
const CHAR_STYLES: Record<string, string> = {
  add: 'added',
  wj: 'words_of_jesus',
  nd: 'divine_name',
  sc: 'small_caps',
  it: 'italic',
  em: 'italic',
  bd: 'bold',
  bdit: 'bold_italic',
  qs: 'selah',
  tl: 'transliteration',
  k: 'keyword',
  pn: 'proper_name',
  sls: 'secondary_language',
};
/** Paragraph-level markers that start a new block of text. */
const BLOCK_NAMES =
  'p|m|pi\\d?|mi|pc|pr|pm[oc]?|pmr|q\\d?|qr|qc|qm\\d?|li\\d?|lim\\d?|nb|b|cls|ph\\d?|tr';
const BLOCKS = new RegExp(`^(${BLOCK_NAMES})$`);
/** Only paragraph markers, then a verse: those breaks belong to the coming verse. */
const BREAKS_THEN_VERSE = new RegExp(`^(?:\\s*\\\\(?:${BLOCK_NAMES})(?![a-z0-9]))*\\s*\\\\v\\s`);
/** Heading-like paragraphs, imported as heading passages. */
const HEADINGS = /^(s\d?|ms\d?|mr|sr|r|sp|d|qa|cd)$/;
/** Book identification and titles. */
const BOOK_META = /^(id|ide|h|toc\d|toca\d|mt\d?|mte\d?|rem|sts|usfm|cl|cp|ca|va|vp)$/;
/** Introductions, which the first import leaves out. */
const INTRO = /^i(mt\d?|s\d?|p|pi|m|mi|pq|mq|pr|q\d?|b|li\d?|ot|o\d?|or|ex|e|mte\d?)$/;
/** Note contents: which parts become the note's text. */
const NOTE_TEXT = /^(ft|fq|fqa|fk|fl|fw|fv|fdc|xt|xq|xk|xta|xop|xdc|xot|xnt)$/;

// One whitespace character after an opening marker belongs to the marker
// (USFM's delimiter), not to the text: "(\\w and\\w*" reads "(and".
const TOKEN = /\\(\+?[a-z][a-z0-9]*(?:\*|(?=\s)\s?|))|([^\\]+)/g;

/** Brackets a word's attributes in the text while it is tokenised (never in USFM itself). */
const ATTR = '\u0001';
const WORD_ATTRS = new RegExp(`${ATTR}([^${ATTR}]*)${ATTR}`);

/**
 * A word's Strong's numbers (and lemma, when given) from its USFM attributes.
 * 'H0430' → 'H430', 'G3056' stays; letters after the number (eBible's
 * 'H0853a') are dropped, as the lexicons number entries without them.
 */
export function wordAttrs(source: string): Record<string, string> | null {
  const attr = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(source)?.[1];
  const strong = (attr('strong') ?? '')
    .split(/[\s,]+/)
    .map((n) => /^([HG])0*(\d{1,5})[a-z]?$/i.exec(n.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => `${(m[1] as string).toUpperCase()}${m[2]}`);
  if (strong.length === 0) return null;
  const lemma = attr('lemma');
  return { strong: [...new Set(strong)].join(' '), ...(lemma ? { lemma } : {}) };
}

export interface UsfmFile {
  name: string;
  content: string;
}

export function parseUsfmEdition(files: UsfmFile[]): ImportedEdition {
  const out: ImportedEdition = { sections: [], passages: [], pages: [], warnings: [] };
  const books = files
    .map((f) => ({ f, code: /^﻿?\\id\s+([0-9A-Z]{3})/m.exec(f.content)?.[1] }))
    .map(({ f, code }) => ({ f, book: code ? bookByUsfm(code) : undefined, code }))
    .filter(({ f, book, code }) => {
      if (!book) out.warnings.push(`skipped ${f.name} (${code ?? 'no \\id'}: not a Bible book)`);
      return Boolean(book);
    })
    .sort((a, b) => (a.book?.num ?? 0) - (b.book?.num ?? 0));
  for (const { f, book } of books) {
    if (book) parseBook(f, book.num, book.osis, out);
  }
  return out;
}

function parseBook(file: UsfmFile, bookNum: number, osis: string, out: ImportedEdition) {
  // A word's attributes (\w word|strong="H1234"\w*) are set aside between
  // ATTR marks, to be read with the word; other markers' attributes are
  // dropped. "~" is a no-break space.
  const content = file.content
    .replace(/^﻿/, '')
    .replace(/\|([^\\|]*?)(?=\\\+?w\*)/g, `${ATTR}$1${ATTR}`)
    .replace(/\|[^\\|]*?(?=\\\+?[a-z][a-z0-9]*\*)/g, '')
    .replace(/~/g, ' ')
    .replace(/\/\//g, '');

  const bookKey = osis;
  const bookSection: ImportedSection = {
    key: bookKey,
    parentKey: null,
    kind: 'book',
    label: osis,
    title: null,
    canonRef: osis,
  };
  out.sections.push(bookSection);

  let chapter = 0;
  let chapterKey = '';
  let headingCount = 0;
  let verse: { first: number; last: number; label: string; text: TextBuilder } | null = null;
  let heading: { style: string; text: TextBuilder } | null = null;
  const pendingBreaks: string[] = [];
  let lineMarker: string | null = null; // \h, \toc… whose text runs to end of line
  let lineText = '';
  let skipping = false; // inside an introduction or a figure
  let note: { kind: string; collect: boolean; text: string } | null = null;
  let skipChars = 0; // the verse number after \v, at the start of the next text
  const pendingHeadings: ImportedPassage[] = [];

  const emitHeading = () => {
    if (!heading) return;
    const { text, markup } = heading.text.finish();
    if (text !== '') {
      const p: ImportedPassage = {
        key: '',
        sectionKey: chapterKey,
        kind: 'heading',
        text,
        markup: [{ start: 0, end: 0, type: 'heading', attrs: { style: heading.style } }, ...markup],
        canonRef: null,
        canon: null,
        pageStart: null,
        pageEnd: null,
        pageBreaks: [],
      };
      if (chapter === 0) pendingHeadings.push(p);
      else {
        p.key = `${chapterKey}.h${++headingCount}`;
        out.passages.push(p);
      }
    }
    heading = null;
  };

  const emitVerse = () => {
    if (!verse) return;
    const { text, markup } = verse.text.finish();
    const ref = `${chapterKey}.${verse.first}`;
    // A verse this translation omits (e.g. WEB Acts 8:37) is kept when it carries
    // the note explaining the omission, so the number does not silently vanish.
    if (text === '' && !markup.some((s) => s.type === 'note')) {
      out.warnings.push(`${ref}: empty verse`);
    } else {
      out.passages.push({
        // The printed number as given: '16', '16-17', or a part such as Brenton's '50a'.
        key: `${chapterKey}.${verse.label}`,
        sectionKey: chapterKey,
        kind: 'verse',
        text,
        markup,
        canonRef: ref,
        canon: [
          bibleOrd({ book: bookNum, chapter, verse: verse.first }),
          bibleOrd({ book: bookNum, chapter, verse: verse.last }),
        ],
        pageStart: null,
        pageEnd: null,
        pageBreaks: [],
      });
    }
    verse = null;
  };

  const endLine = () => {
    if (!lineMarker) return;
    const value = lineText.replace(/\s+/g, ' ').trim();
    if (value) {
      // \h is the running header: the book's short name in this edition's language.
      if (lineMarker === 'h') bookSection.label = value;
      if (lineMarker === 'toc1' || (/^mt1?$/.test(lineMarker) && !bookSection.title)) {
        bookSection.title = value;
      }
    }
    lineMarker = null;
    lineText = '';
  };

  /** The builder that text currently goes to. */
  const target = (): TextBuilder | null => {
    if (heading) return heading.text;
    if (verse) return verse.text;
    return null;
  };

  for (const m of content.matchAll(TOKEN)) {
    const marker = m[1];
    const text = m[2];

    if (text !== undefined) {
      let t = text;
      if (skipChars > 0) {
        t = t.slice(skipChars);
        skipChars = 0;
      }
      const attrs = WORD_ATTRS.exec(t);
      if (attrs) {
        t = t.replace(attrs[0], '');
        const word = wordAttrs(attrs[1] as string);
        if (word && !note && !skipping) target()?.setAttrs('word', word);
      }
      if (lineMarker) {
        const nl = t.indexOf('\n');
        if (nl === -1) {
          lineText += t;
          continue;
        }
        lineText += t.slice(0, nl);
        endLine();
        t = t.slice(nl + 1);
      }
      if (note) {
        if (note.collect) note.text += t;
        continue;
      }
      if (skipping) continue;
      if (heading) {
        // A heading paragraph ends at the end of its line.
        const nl = t.indexOf('\n');
        if (nl === -1) {
          heading.text.append(t);
          continue;
        }
        heading.text.append(t.slice(0, nl));
        emitHeading();
        t = t.slice(nl + 1);
      }
      target()?.append(t);
      continue;
    }

    const name = (marker as string).replace(/^\+/, '').trimEnd();
    const closing = name.endsWith('*');
    const base = closing ? name.slice(0, -1) : name;
    endLine();

    // ---- notes: \f … \f*, \fe … \fe*, \x … \x*
    if (base === 'f' || base === 'fe' || base === 'x' || base === 'ef' || base === 'ex') {
      if (!closing) {
        note = {
          kind: base.startsWith('x') || base === 'ex' ? 'xref' : 'footnote',
          collect: false,
          text: '',
        };
      } else if (note) {
        const body = note.text.replace(/\s+/g, ' ').trim();
        const t = target();
        if (body && t && !skipping) t.point('note', { kind: note.kind, text: body });
        note = null;
      }
      continue;
    }
    if (note) {
      if (!closing) note.collect = NOTE_TEXT.test(base);
      continue;
    }

    if (base === 'fig' || base === 'rq' || base === 'ndx' || base === 'jmp') {
      // Figures and inline quotation references: content left out.
      if (base === 'fig' || base === 'rq') skipping = !closing;
      continue;
    }

    if (base === 'w') {
      // A word with Strong's numbers becomes a 'word' span; any other word is plain text.
      if (closing) target()?.closeIfAttrs('word');
      else target()?.open('word');
      continue;
    }

    if (closing) {
      const type = CHAR_STYLES[base];
      if (type) target()?.close(type);
      continue;
    }

    if (base === 'c') {
      const n = /^\s*(\d+)/.exec(content.slice((m.index ?? 0) + m[0].length))?.[1];
      emitVerse();
      emitHeading();
      skipping = false;
      chapter = Number(n);
      chapterKey = `${osis}.${chapter}`;
      headingCount = 0;
      out.sections.push({
        key: chapterKey,
        parentKey: bookKey,
        kind: 'chapter',
        label: String(chapter),
        title: null,
        canonRef: chapterKey,
      });
      for (const h of pendingHeadings.splice(0)) {
        h.key = `${chapterKey}.h${++headingCount}`;
        h.sectionKey = chapterKey;
        out.passages.push(h);
      }
      // Swallow the chapter number that follows.
      lineMarker = 'c';
      continue;
    }

    if (base === 'v') {
      emitHeading();
      emitVerse();
      skipping = false;
      const rest = content.slice((m.index ?? 0) + m[0].length);
      const num = /^\s*(\d+)[a-z]?(?:\s*[-–]\s*(\d+)[a-z]?)?\s?/.exec(rest);
      if (!num || chapter === 0) {
        out.warnings.push(`${osis}: verse marker without a number or chapter`);
        continue;
      }
      verse = {
        first: Number(num[1]),
        last: Number(num[2] ?? num[1]),
        label: num[0].replace(/\s/g, '').replace('–', '-'),
        text: new TextBuilder(),
      };
      for (const style of pendingBreaks.splice(0)) verse.text.point('break', { style });
      skipChars = num[0].length;
      continue;
    }

    if (HEADINGS.test(base)) {
      emitHeading();
      if (base !== 'r' && base !== 'd' && base !== 'sr' && base !== 'mr') emitVerse();
      heading = { style: base, text: new TextBuilder() };
      skipping = false;
      continue;
    }

    if (BOOK_META.test(base)) {
      lineMarker = base;
      continue;
    }

    if (INTRO.test(base)) {
      emitHeading();
      skipping = true;
      continue;
    }

    if (BLOCKS.test(base)) {
      emitHeading();
      skipping = false;
      const style = base === 'tr' ? 'row' : base;
      // A break directly before a verse number belongs to that verse.
      const beforeVerse = BREAKS_THEN_VERSE.test(content.slice((m.index ?? 0) + m[0].length));
      if (verse && !verse.text.empty && !beforeVerse) verse.text.point('break', { style });
      else pendingBreaks.push(style);
      continue;
    }

    const charType = CHAR_STYLES[base];
    if (charType) {
      target()?.open(charType);
      continue;
    }
    // Table cells and other markers: their text is kept as plain text.
    if (/^(tc|th|tcr|thr)\d*$/.test(base)) target()?.append(' ');
  }
  endLine();
  emitHeading();
  emitVerse();
}
