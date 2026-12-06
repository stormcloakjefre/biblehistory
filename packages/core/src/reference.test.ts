import { describe, expect, it } from 'vitest';
import { findBook, formatReference, mapChapter, parseReference } from './reference.ts';

const ref = (s: string) => {
  const r = parseReference(s);
  return r && { book: r.book.osis, chapter: r.chapter, verse: r.verse, verseEnd: r.verseEnd };
};

describe('Bible references', () => {
  it('reads the common ways of writing a reference', () => {
    expect(ref('Jn 3:5')).toEqual({ book: 'John', chapter: 3, verse: 5, verseEnd: null });
    expect(ref('john 3.16-18')).toEqual({ book: 'John', chapter: 3, verse: 16, verseEnd: 18 });
    expect(ref('1 Cor 13')).toEqual({ book: '1Cor', chapter: 13, verse: null, verseEnd: null });
    expect(ref('II Kings 2:11')).toEqual({ book: '2Kgs', chapter: 2, verse: 11, verseEnd: null });
    expect(ref('Ps. 23:1–4')).toEqual({ book: 'Ps', chapter: 23, verse: 1, verseEnd: 4 });
    expect(ref('Song of Songs 2')).toMatchObject({ book: 'Song', chapter: 2 });
    expect(ref('Rev 21')).toMatchObject({ book: 'Rev', chapter: 21 });
    expect(ref('Phlm 1:6')).toMatchObject({ book: 'Phlm', verse: 6 });
    expect(ref('Gen 31:50a')).toMatchObject({ book: 'Gen', verse: 50 });
  });

  it('refuses text that is not a reference', () => {
    expect(ref('grace')).toBeNull();
    expect(ref('born again')).toBeNull();
    expect(ref('Jo')).toBeNull();
    expect(findBook('J')).toBeUndefined();
  });

  it('refuses an ambiguous prefix rather than guessing', () => {
    expect(findBook('Ju')).toBeUndefined(); // Jude or Judges
    expect(findBook('Phi')).toBeUndefined(); // Philippians or Philemon
    expect(findBook('Deut')?.osis).toBe('Deut');
  });

  it('formats a reference', () => {
    expect(formatReference(parseReference('jn 3:16-18') as never)).toBe('John 3:16–18');
  });

  it('maps chapters whose numbering differs', () => {
    const b = (s: string) => findBook(s) as never;
    expect(mapChapter(b('Ps'), 51, 1, 'LXX')).toEqual({ chapter: 50, verse: null, shifted: true });
    expect(mapChapter(b('Ps'), 23, 1, 'KJV')).toEqual({ chapter: 23, verse: 1, shifted: false });
    expect(mapChapter(b('Ps'), 116, 12, 'LXX').chapter).toBe(115);
    expect(mapChapter(b('Mal'), 4, 5, 'MT')).toEqual({ chapter: 3, verse: 23, shifted: true });
    expect(mapChapter(b('Joel'), 2, 28, 'MT')).toEqual({ chapter: 3, verse: 1, shifted: true });
    expect(mapChapter(b('Joel'), 2, 28, 'KJV').shifted).toBe(false);
  });
});
