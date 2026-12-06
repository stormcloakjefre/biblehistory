// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { makeAnchor } from './anchor.ts';
import { passageDomText, passageRangeToDom, rangeToPassageRange } from './dom-anchor.ts';

/*
 * Rendered like the reader: verse numbers, note markers and spacing are
 * marked data-nontext; the passage text is split across styled spans.
 * Passage c holds an astral character and decomposed-looking Greek (NFC).
 */
const HTML = `
<div id="root">
  <p>
    <span data-passage-id="a"><sup data-nontext>1</sup>In <span class="i">the</span> beginning<button data-nontext>*</button> was the Word.<span data-nontext> </span></span>
    <span data-passage-id="b"><sup data-nontext>2</sup>The 𝔊 same was with God.<span data-nontext> </span></span>
  </p>
  <p><span data-passage-id="c"><sup data-nontext>3</sup>ἐν ἀρχῇ ἦν ὁ λόγος</span></p>
</div>`;

const passages = [
  { id: 'a', text: 'In the beginning was the Word.' },
  { id: 'b', text: 'The 𝔊 same was with God.' },
  { id: 'c', text: 'ἐν ἀρχῇ ἦν ὁ λόγος' },
];

let root: HTMLElement;
const pass = (id: string) => root.querySelector(`[data-passage-id="${id}"]`) as HTMLElement;
const textNode = (el: Element, i = 0) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const all: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) all.push(n as Text);
  return all.filter((t) => !t.parentElement?.closest('[data-nontext]'))[i] as Text;
};
const select = (sn: Node, so: number, en: Node, eo: number) => {
  const r = document.createRange();
  r.setStart(sn, so);
  r.setEnd(en, eo);
  return rangeToPassageRange(r, root);
};

beforeEach(() => {
  document.body.innerHTML = HTML;
  root = document.getElementById('root') as HTMLElement;
});

describe('DOM ⇄ passage mapping', () => {
  it('reads the passage text without verse numbers or note markers', () => {
    expect(passages.map((p) => passageDomText(pass(p.id)))).toEqual(passages.map((p) => p.text));
  });

  it('maps a selection inside styled spans to code-point offsets', () => {
    // "the beginning": starts in the italic span, ends in the next text node.
    const r = select(textNode(pass('a'), 1), 0, textNode(pass('a'), 2), 10);
    expect(r).toEqual({
      start: { passageId: 'a', offset: 3 },
      end: { passageId: 'a', offset: 16 },
    });
    expect(makeAnchor(passages, r?.start as never, r?.end as never).exact).toBe('the beginning');
  });

  it('counts an astral character as one code point', () => {
    const t = textNode(pass('b'));
    // UTF-16: "The " (4) + 𝔊 (2 units) → "same" starts at unit 7, code point 6.
    const r = select(t, 7, t, 11);
    expect(r).toEqual({
      start: { passageId: 'b', offset: 6 },
      end: { passageId: 'b', offset: 10 },
    });
  });

  it('snaps a selection that starts on a verse number to the passage text', () => {
    const verseNum = pass('b').querySelector('sup') as Element;
    const r = select(verseNum.firstChild as Node, 0, textNode(pass('b')), 3);
    expect(r?.start).toEqual({ passageId: 'b', offset: 0 });
  });

  it('maps a selection across paragraphs and passages', () => {
    const r = select(textNode(pass('a'), 3), 9, textNode(pass('c')), 2);
    expect(r).toEqual({
      start: { passageId: 'a', offset: 25 },
      end: { passageId: 'c', offset: 2 },
    });
    expect(makeAnchor(passages, r?.start as never, r?.end as never).exact).toBe(
      'Word.\nThe 𝔊 same was with God.\nἐν',
    );
  });

  it('snaps an end that falls between paragraphs back to the previous passage', () => {
    const between = root.querySelector('p') as Element; // end after the first paragraph's children
    const r = select(textNode(pass('a')), 0, between, between.childNodes.length);
    expect(r?.end).toEqual({ passageId: 'b', offset: 24 });
  });

  it('refuses a selection that covers only non-text parts', () => {
    const sup = pass('a').querySelector('sup') as Element;
    expect(select(sup.firstChild as Node, 0, sup.firstChild as Node, 1)).toBeNull();
  });

  it('turns passage points back into a DOM range with the same text', () => {
    const range = passageRangeToDom(
      { passageId: 'b', offset: 4 },
      { passageId: 'b', offset: 10 },
      root,
    );
    expect(range?.toString()).toBe('𝔊 same');
    const multi = passageRangeToDom(
      { passageId: 'a', offset: 25 },
      { passageId: 'b', offset: 3 },
      root,
    );
    expect(multi?.toString().replace(/\s+/g, ' ')).toContain('Word.');
  });
});
