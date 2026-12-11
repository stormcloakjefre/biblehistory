import { describe, expect, it } from 'vitest';
import { parseGutenbergHtml } from './gutenberg.ts';

const doc = (body: string) =>
  parseGutenbergHtml(`<!DOCTYPE html><html><head><title>x</title></head><body>
    <section class="pg-boilerplate pgheader" id="pg-header"><h2 id="pg-title-no-subtitle">The Test Book</h2><p>Licence header text.</p></section>
    ${body}
    <section class="pg-boilerplate" id="pg-footer"><h2>THE FULL PROJECT GUTENBERG LICENSE</h2><p>Licence footer text.</p></section>
  </body></html>`);

describe('Gutenberg HTML importer', () => {
  const ed = doc(`
    <p class="center">A PREFACE LINE</p>
    <h2>CHAPTER I.</h2>
    <p><span class="pagenum">[Pg 1]</span>In the <i>beginning</i><a href="#Footnote_1" class="fnanchor">[1]</a> of the book.</p>
    <h3>A part</h3>
    <p>First line<br>second line<span class="pagenum">[Pg 2]</span> on page two.</p>
    <div class="poem"><div class="stanza"><div class="verse">A line of verse</div></div></div>
    <h2>CHAPTER II.</h2>
    <h3>Another part</h3>
    <p>Second chapter.</p>
    <div class="footnotes"><div class="footnote" id="Footnote_1"><a class="label" href="#FNanchor_1">[1]</a> The note text.</div></div>
    `);

  it('takes the title from the header and leaves the licence out of the text', () => {
    expect(ed.title).toBe('The Test Book');
    const all = ed.passages.map((p) => p.text).join(' ');
    expect(all).not.toContain('Licence');
  });

  it('splits chapters at the repeated heading level and subsections at the next one', () => {
    expect(ed.sections.map((s) => [s.key, s.parentKey, s.kind, s.title])).toEqual([
      ['front', null, 'front', 'Front matter'],
      ['s1', null, 'chapter-like', 'CHAPTER I.'],
      ['s2', 's1', 'subsection', 'A part'],
      ['s3', null, 'chapter-like', 'CHAPTER II.'],
      ['s4', 's3', 'subsection', 'Another part'],
    ]);
    expect(ed.passages[0]).toMatchObject({ sectionKey: 'front', text: 'A PREFACE LINE' });
  });

  it('turns footnote anchors into notes and does not repeat the footnote', () => {
    const p = ed.passages.find((x) => x.text.startsWith('In the'));
    expect(p?.text).toBe('In the beginning of the book.');
    expect(p?.markup).toContainEqual({ start: 7, end: 16, type: 'italic' });
    expect(p?.markup.find((s) => s.type === 'note')?.attrs).toEqual({
      kind: 'footnote',
      text: 'The note text.',
      mark: '1',
    });
    expect(ed.passages.some((x) => x.text.includes('The note text'))).toBe(false);
  });

  it('records printed pages and page breaks', () => {
    expect(ed.pages).toEqual(['1', '2']);
    const p = ed.passages.find((x) => x.text.startsWith('First line'));
    expect(p?.pageStart).toBe(0);
    expect(p?.pageEnd).toBe(1);
    expect(p?.pageBreaks).toHaveLength(1);
    expect(p?.markup.some((s) => s.type === 'break')).toBe(true);
  });

  it('keeps verse lines as lines', () => {
    expect(ed.passages.find((x) => x.text === 'A line of verse')?.kind).toBe('line');
  });
});

describe('Gutenberg TEI notes', () => {
  it('turns a closing list of notes into notes on their anchors', () => {
    const t = doc(`<h2>I</h2><h2>II</h2><h2>III</h2>
      <p>The vision<a href="#note_2" id="noteref_2"><span>2</span></a> fails.</p>
      <div id="footnotes"><h1>Footnotes</h1><dl class="tei tei-list-footnotes">
      <dt><a href="#noteref_2" id="note_2">2.</a></dt><dd>Prov. xxix. 18.</dd></dl></div>`);
    const texts = t.passages.map((x) => x.text);
    expect(texts).not.toContain('Prov. xxix. 18.');
    expect(texts).not.toContain('Footnotes');
    const p = t.passages.find((x) => x.text.startsWith('The vision'));
    expect(JSON.stringify(p)).toContain('Prov. xxix. 18.');
  });
});

describe('Gutenberg tables', () => {
  it('makes a row of plain cells one passage, its empty cells left out', () => {
    const t = doc(`<h2>INDEX</h2><h2>A</h2><h2>B</h2>
      <table><tr><td>Genesis 1:1</td><td></td><td>i. 113</td></tr>
      <tr><td>Exodus 3:14</td><td>i. 125</td></tr></table>`);
    expect(t.passages.map((x) => x.text).filter((x) => x.includes(':'))).toEqual([
      'Genesis 1:1 · i. 113',
      'Exodus 3:14 · i. 125',
    ]);
  });

  it('reads a cell holding paragraphs as paragraphs', () => {
    const t = doc('<table><tr><td><p>One paragraph.</p><p>Another.</p></td></tr></table>');
    expect(t.passages.map((x) => x.text)).toEqual(['One paragraph.', 'Another.']);
  });
});

describe('Gutenberg title pages', () => {
  it('does not take a twice-used title-page level for chapters', () => {
    const ed = doc(`
      <h1>SELECTED SERMONS</h1><h1>AN AUTHOR</h1>
      <h2>I. One</h2><p>a</p><h2>II. Two</h2><p>b</p><h2>III. Three</h2><p>c</p>`);
    expect(ed.sections.map((s) => [s.title, s.parentKey])).toEqual([
      ['Front matter', null],
      ['I. One', null],
      ['II. Two', null],
      ['III. Three', null],
    ]);
  });
});

describe('Gutenberg covers', () => {
  it("takes the book's own scanned cover, not the generated one", async () => {
    const { gutenbergCover } = await import('./fetch.ts');
    const base = 'https://www.gutenberg.org/cache/epub/31263/pg31263-images.html';
    expect(
      gutenbergCover('<p><img alt="Front Cover" src="images/cover.jpg" width="399"></p>', base),
    ).toBe('https://www.gutenberg.org/cache/epub/31263/images/cover.jpg');
    expect(gutenbergCover('<img alt="A figure" src="images/fig1.jpg">', base)).toBeUndefined();
  });
});
