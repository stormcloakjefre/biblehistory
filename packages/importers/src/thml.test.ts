import { describe, expect, it } from 'vitest';
import { parseThml } from './thml.ts';

const doc = (body: string) =>
  parseThml(
    `<?xml version="1.0"?><ThML><ThML.head><DC><DC.Title>Test Volume</DC.Title></DC></ThML.head><ThML.body>${body}</ThML.body></ThML>`,
  );

describe('ThML importer', () => {
  const ed = doc(`
    <pb n="i" id="i-Page_i"/>
    <div1 title="Tractate I" shorttitle="Tract. I" type="Tractate" id="ii">
      <h2 id="ii-p0">TRACTATE I.</h2>
      <p id="ii-p1">In <i>the</i> beginning<note n="1" id="ii-p1.1">A <i>note</i>.</note> was the Word (<scripRef passage="John i. 1" osisRef="Bible:John.1.1">John i. 1</scripRef>).</p>
      <p id="ii-p2">Before the page <pb n="2" id="ii-Page_2"/>after the page.</p>
      <p id="ii-p3"><pb n="3"/>Starts on page three.</p>
      <p id="ii-p4"/>
      <scripCom type="Commentary" osisRef="Bible:John.1"/>
    </div1>`);

  it('reads the title, sections and page labels', () => {
    expect(ed.title).toBe('Test Volume');
    expect(ed.sections).toEqual([
      {
        key: 'ii',
        parentKey: null,
        kind: 'tractate',
        label: 'Tract. I',
        title: 'Tractate I',
        canonRef: null,
      },
    ]);
    expect(ed.pages).toEqual(['i', '2', '3']);
    expect(ed.warnings).toEqual([]);
  });

  it('keeps paragraph ids as passage keys and skips empty paragraphs', () => {
    expect(ed.passages.map((p) => `${p.kind}:${p.key}`)).toEqual([
      'heading:ii-p0',
      'paragraph:ii-p1',
      'paragraph:ii-p2',
      'paragraph:ii-p3',
    ]);
  });

  it('records italics, footnotes and Scripture references as spans', () => {
    const p = ed.passages[1];
    expect(p?.text).toBe('In the beginning was the Word (John i. 1).');
    expect(p?.markup).toContainEqual({ start: 3, end: 6, type: 'italic' });
    expect(p?.markup).toContainEqual({
      start: 16,
      end: 16,
      type: 'note',
      attrs: { kind: 'footnote', text: 'A note.', mark: '1' },
    });
    expect(p?.markup).toContainEqual({
      start: 31,
      end: 40,
      type: 'scripture',
      attrs: { osis: 'John.1.1', ref: 'John i. 1' },
    });
  });

  it('places page breaks inside and at the start of paragraphs', () => {
    const [, , across, starts] = ed.passages;
    expect(across).toMatchObject({
      pageStart: 0,
      pageEnd: 1,
      pageBreaks: [{ offset: 16, page_index: 1 }],
    });
    expect(starts).toMatchObject({ pageStart: 2, pageEnd: 2, pageBreaks: [] });
  });
});

describe('ThML text outside paragraphs', () => {
  it('keeps loose text as a paragraph and treats a plain div as a wrapper', () => {
    const ed = doc(`
      <div1 title="Chapter I" type="Chapter" id="c1">
        <h2 id="c1-h">Chapter I.</h2>
        <argument id="c1-a">The <i>summary</i> of the chapter.</argument>
        <div class="Commentary" id="Bible:John.1.1">
          <p id="c1-p1">Commentary text.</p>
        </div>
        Trailing words.
      </div1>`);
    expect(ed.sections.map((s) => s.key)).toEqual(['c1']);
    expect(ed.passages.map((p) => p.text)).toEqual([
      'Chapter I.',
      'The summary of the chapter.',
      'Commentary text.',
      'Trailing words.',
    ]);
    expect(ed.warnings).toEqual([]);
  });
});
