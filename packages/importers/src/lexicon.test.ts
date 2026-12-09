import { describe, expect, it } from 'vitest';
import { parseStrongsDictionary } from './lexicon.ts';

describe('parseStrongsDictionary', () => {
  it('reads the entries and the rights header of an Open Scriptures file', () => {
    const js = `/**
 * Copyright 2010, Open Scriptures. CC-BY-SA. Derived from XML.
 */

var strongsHebrewDictionary = {"H430":{"lemma":"אֱלֹהִים","xlit":"ʼĕlôhîym","pron":"el-o-heem'","derivation":"plural of H433 (אֱלוֹהַּ);","strongs_def":"gods in the ordinary sense; but specifically used (in the plural thus, especially with the article) of the supreme God","kjv_def":"angels, [idiom] exceeding, God (gods)"},
"H0001":{"lemma":"אָב","xlit":"ʼâb","strongs_def":"father"},
"H1":{"lemma":"duplicate"},
"H2":{"xlit":"no lemma"}
};

module.exports = strongsHebrewDictionary;`;
    const { entries, header } = parseStrongsDictionary(js);
    expect(header).toContain('CC-BY-SA');
    expect(entries.map((e) => [e.strong, e.lemma])).toEqual([
      ['H1', 'אָב'],
      ['H430', 'אֱלֹהִים'],
    ]);
    expect(entries[1]).toMatchObject({
      transliteration: 'ʼĕlôhîym',
      pronunciation: "el-o-heem'",
      kjvUsage: 'angels, [idiom] exceeding, God (gods)',
      derivation: 'plural of H433 (אֱלוֹהַּ);',
    });
    const greek = parseStrongsDictionary(
      'var d = {"G3056":{"lemma":"λόγος","translit":"lógos","strongs_def":" something said"}};',
    );
    expect(greek.entries[0]).toMatchObject({
      strong: 'G3056',
      transliteration: 'lógos',
      definition: 'something said',
    });
  });
});
