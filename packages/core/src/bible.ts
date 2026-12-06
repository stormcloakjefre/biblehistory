/**
 * Bible canonical ordinal: book, chapter and verse packed as BBCCCVVV, so a
 * verse range is an integer range. Mirrors library.bible_ord() in SQL.
 */
export interface VerseRef {
  book: number;
  chapter: number;
  verse: number;
}

export function bibleOrd({ book, chapter, verse }: VerseRef): number {
  for (const [name, value, max] of [
    ['book', book, 999],
    ['chapter', chapter, 999],
    ['verse', verse, 999],
  ] as const) {
    if (!Number.isInteger(value) || value < 0 || value > max) {
      throw new RangeError(`${name} ${value} is out of range 0–${max}`);
    }
  }
  return book * 1_000_000 + chapter * 1_000 + verse;
}

export function fromBibleOrd(ord: number): VerseRef {
  return {
    book: Math.floor(ord / 1_000_000),
    chapter: Math.floor(ord / 1_000) % 1_000,
    verse: ord % 1_000,
  };
}
