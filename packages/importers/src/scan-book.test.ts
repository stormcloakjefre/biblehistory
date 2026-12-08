/** Scanned books in the catalogue (archive-pdf): running heads, broken words, chapters. */
import { describe, expect, it } from 'vitest';
import { buildPdfEdition, UploadError } from './upload.ts';

// A small book page placed in the middle of a large scan, as the Internet
// Archive's PDFs often are: the running head sits far from the page's top edge.
const page = (n: number, head: string | null, body: string[]) => {
  const lines = [
    ...(head ? [{ text: n % 2 ? `${head} ${n}` : `${n} THE BOOK`, y: 400 }] : []),
    ...body.map((text, i) => ({ text, y: 420 + i * 12 })),
  ];
  return {
    width: 600,
    height: 834,
    lines: lines.map((l) => ({ ...l, x: 100, right: 400, size: 10 })),
  };
};

describe('scanned books', () => {
  const pages = [
    page(1, null, ['junk *^ ¬ cover']),
    page(2, null, ['CHAPTER I', 'HAVE FAITH', 'We have a wonder¬', 'ful God.']),
    ...[3, 4, 5, 6, 7].map((n) => page(n, 'HAVE FAITH', [`Verse ${n}.`])),
    page(8, 'x', ['CHAPTER II', 'DELIVERANCE', 'Here was a woman.']),
    ...[9, 10, 11, 12, 13].map((n) => page(n, 'DELIVERANCE', [`Line ${n}.`])),
  ];
  const labels = pages.map((_, i) => String(i + 1));

  it('drops running heads anywhere on the page, joins broken words, starts chapters', () => {
    const ed = buildPdfEdition(pages, labels, [], {
      textFrom: 1,
      chapter: /^CHAPTER\b/,
      titles: ['I. Have Faith', 'II. Deliverance'],
    });
    expect(ed.sections.map((s) => s.title)).toEqual(['I. Have Faith', 'II. Deliverance']);
    const text = ed.passages.map((p) => p.text).join('\n');
    expect(text).not.toMatch(/THE BOOK|junk/);
    expect(text).not.toMatch(/HAVE FAITH \d/);
    expect(text).toContain('We have a wonderful God.');
    const second = ed.passages.filter((p) => p.sectionKey === ed.sections[1]?.key);
    expect(second.slice(0, 2)).toMatchObject([
      { kind: 'heading', text: 'CHAPTER II DELIVERANCE' },
      { kind: 'paragraph', text: 'Here was a woman.' },
    ]);
  });

  it('refuses when the chapters found differ from the titles given', () => {
    expect(() =>
      buildPdfEdition(pages, labels, [], { chapter: /^CHAPTER\b/, titles: ['Only one'] }),
    ).toThrow(UploadError);
  });
});
