/**
 * Text folded for searching on the device (offline search, SQLite FTS5).
 * The same idea as the server's library.fold_marks (migration 0005): accents,
 * breathings and Hebrew vowel points are ignored, final sigma counts as
 * sigma, and the Hebrew maqaf separates words. Letter case is ignored too.
 *
 *   foldForSearch('Ἐν ἀρχῇ ἦν ὁ λόγος') === 'εν αρχη ην ο λογοσ'
 */
export function foldForSearch(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/־/g, ' ')
      // After lowercasing: a capital Σ at the end of a word lowercases to ς.
      .toLowerCase()
      .replace(/ς/g, 'σ')
      .normalize('NFC')
  );
}

/** The words of a search, folded: what the user typed, split on anything that is not a letter or digit. */
export function searchTerms(query: string): string[] {
  return foldForSearch(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}
