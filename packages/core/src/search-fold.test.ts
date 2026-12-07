import { describe, expect, it } from 'vitest';
import { foldForSearch, searchTerms } from './search-fold.ts';

describe('foldForSearch', () => {
  it('ignores Greek accents and breathings, and final sigma', () => {
    expect(foldForSearch('Ἐν ἀρχῇ ἦν ὁ λόγος')).toBe('εν αρχη ην ο λογοσ');
    expect(foldForSearch('ΛΌΓΟΣ')).toBe(foldForSearch('λόγος'));
  });

  it('ignores Hebrew points and splits at the maqaf', () => {
    expect(foldForSearch('בְּרֵאשִׁ֖ית')).toBe('בראשית');
    expect(foldForSearch('אֶת־הָאָֽרֶץ')).toBe('את הארץ');
  });

  it('folds Latin accents and case', () => {
    expect(foldForSearch('Café Élan')).toBe('cafe elan');
  });

  it('splits a query into folded words', () => {
    expect(searchTerms('  God’s  “love”, λόγος! ')).toEqual(['god', 's', 'love', 'λογοσ']);
  });
});
