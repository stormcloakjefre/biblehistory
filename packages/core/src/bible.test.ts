import { describe, expect, it } from 'vitest';
import { bibleOrd, fromBibleOrd } from './bible.ts';

describe('bibleOrd (mirrors library.bible_ord)', () => {
  it('packs book, chapter, verse as BBCCCVVV', () => {
    expect(bibleOrd({ book: 43, chapter: 3, verse: 16 })).toBe(43003016);
    expect(fromBibleOrd(43003016)).toEqual({ book: 43, chapter: 3, verse: 16 });
  });

  it('orders verses across chapter boundaries', () => {
    expect(bibleOrd({ book: 43, chapter: 2, verse: 25 })).toBeLessThan(
      bibleOrd({ book: 43, chapter: 3, verse: 1 }),
    );
  });

  it('rejects out-of-range parts', () => {
    expect(() => bibleOrd({ book: 43, chapter: 1000, verse: 1 })).toThrow(RangeError);
    expect(() => bibleOrd({ book: 43, chapter: 1, verse: 1.5 })).toThrow(RangeError);
  });
});

describe('BIBLE_BOOKS', () => {
  it('numbers John 43, as the canonical ordinals assume, and keeps codes unique', async () => {
    const { BIBLE_BOOKS, bookByOsis, bookByUsfm } = await import('./books.ts');
    expect(bookByOsis('John')?.num).toBe(43);
    expect(bookByUsfm('jhn')?.osis).toBe('John');
    expect(bookByOsis('Mal')?.num).toBe(39);
    expect(bookByOsis('Rev')?.num).toBe(66);
    expect(new Set(BIBLE_BOOKS.map((b) => b.num)).size).toBe(BIBLE_BOOKS.length);
    expect(new Set(BIBLE_BOOKS.map((b) => b.usfm)).size).toBe(BIBLE_BOOKS.length);
  });
});
