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
