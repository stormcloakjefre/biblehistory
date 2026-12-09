import { describe, expect, it } from 'vitest';
import { parseUsfmEdition } from './usfm.ts';

const book = (body: string) =>
  parseUsfmEdition([
    { name: '44JHN.usfm', content: `\\id JHN test\n\\h John\n\\toc1 The Gospel of John\n${body}` },
  ]);
const verse = (ed: ReturnType<typeof book>, key: string) => {
  const p = ed.passages.find((x) => x.key === key);
  if (!p) throw new Error(`no passage ${key}`);
  return p;
};

describe('USFM importer', () => {
  it('builds book and chapter sections and verse keys with canon ordinals', () => {
    const ed = book('\\c 3\n\\p\n\\v 16 For God so loved the world.\n\\v 17 For God sent not.');
    expect(ed.sections.map((s) => s.key)).toEqual(['John', 'John.3']);
    const v = verse(ed, 'John.3.16');
    expect(v.text).toBe('For God so loved the world.');
    expect(v.canon).toEqual([43003016, 43003016]);
  });

  it('treats the space after an opening marker as part of the marker', () => {
    const ed = book('\\c 1\n\\p\n\\v 1 In the beginning (\\add and\\add*) the Word.');
    const v = verse(ed, 'John.1.1');
    expect(v.text).toBe('In the beginning (and) the Word.');
    expect(v.markup).toContainEqual({ start: 18, end: 21, type: 'added' });
  });

  it("keeps Strong's numbers as word spans, and the words as text", () => {
    const ed = book(
      '\\c 1\n\\p\n\\v 1 \\w In|strong="G1722"\\w* \\w the beginning|strong="G0746" lemma="ἀρχή"\\w* was \\wj \\+w Word|strong="G3056"\\+w*\\wj* \\w and|x-morph="C"\\w* \\w God|strong="H0430a,H0853"\\w*.',
    );
    const v = verse(ed, 'John.1.1');
    expect(v.text).toBe('In the beginning was Word and God.');
    expect(v.markup.filter((m) => m.type === 'word')).toEqual([
      { start: 0, end: 2, type: 'word', attrs: { strong: 'G1722' } },
      { start: 3, end: 16, type: 'word', attrs: { strong: 'G746', lemma: 'ἀρχή' } },
      { start: 21, end: 25, type: 'word', attrs: { strong: 'G3056' } },
      { start: 30, end: 33, type: 'word', attrs: { strong: 'H430 H853' } },
    ]);
    expect(v.markup).toContainEqual({ start: 21, end: 25, type: 'words_of_jesus' });
  });

  it('turns footnotes into note points with their text', () => {
    const ed = book('\\c 1\n\\p\n\\v 1 Word\\f + \\fr 1:1 \\ft Or, reason\\f* was.');
    const v = verse(ed, 'John.1.1');
    expect(v.text).toBe('Word was.');
    const note = v.markup.find((m) => m.type === 'note');
    expect(note?.start).toBe(4);
    expect(note?.attrs).toMatchObject({
      kind: 'footnote',
      text: expect.stringContaining('Or, reason'),
    });
  });

  it('attaches paragraph breaks to the verse that follows them', () => {
    const ed = book('\\c 1\n\\p\n\\v 1 One.\n\\b\n\\m\n\\v 2 Two.');
    expect(verse(ed, 'John.1.1').markup.filter((m) => m.type === 'break')).toHaveLength(1);
    const breaks = verse(ed, 'John.1.2').markup.filter((m) => m.type === 'break');
    expect(breaks.map((b) => b.attrs?.style)).toEqual(['b', 'm']);
  });

  it('keys verse bridges by their range', () => {
    const ed = book('\\c 1\n\\p\n\\v 1-2 Both verses.');
    expect(verse(ed, 'John.1.1-2').canon).toEqual([43001001, 43001002]);
  });

  it('keeps lettered verse parts apart from the verse', () => {
    const ed = book('\\c 1\n\\p\n\\v 50 Whole.\n\\v 50a Part.');
    expect(verse(ed, 'John.1.50a')).toMatchObject({ text: 'Part.', canon: [43001050, 43001050] });
    expect(verse(ed, 'John.1.50').text).toBe('Whole.');
  });

  it('keeps an omitted verse that carries an explanatory note', () => {
    const ed = book(
      '\\c 5\n\\p\n\\v 3 Waiting.\n\\v 4 \\f + \\ft Some manuscripts add…\\f*\n\\v 5 A man.',
    );
    expect(verse(ed, 'John.5.4').text).toBe('');
    expect(verse(ed, 'John.5.4').markup[0]?.type).toBe('note');
  });

  it('turns section headings into heading passages', () => {
    const ed = book('\\c 1\n\\s1 The Word Became Flesh\n\\p\n\\v 1 In the beginning.');
    const h = ed.passages.find((p) => p.kind === 'heading');
    expect(h?.text).toBe('The Word Became Flesh');
    expect(ed.passages.indexOf(h as never)).toBeLessThan(
      ed.passages.indexOf(verse(ed, 'John.1.1')),
    );
  });

  it('skips files that are not Bible books, with a warning', () => {
    const ed = parseUsfmEdition([{ name: 'FRT.usfm', content: '\\id FRT front matter' }]);
    expect(ed.passages).toHaveLength(0);
    expect(ed.warnings.length).toBeGreaterThan(0);
  });
});
