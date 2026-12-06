import { describe, expect, it } from 'vitest';
import { anchorSegments, makeAnchor, relocateAnchor, resolveAnchorText } from './anchor.ts';

const passages = [
  { id: 'a', text: 'In the beginning was the Word.' },
  { id: 'b', text: 'The same was in the beginning with God.' },
  { id: 'c', text: 'Ἐν ἀρχῇ ἦν ὁ λόγος 𝔊.' }, // Greek with an astral character
];

describe('makeAnchor', () => {
  it('records the exact text and 32 code points of context across passages', () => {
    const a = makeAnchor(passages, { passageId: 'b', offset: 0 }, { passageId: 'b', offset: 8 });
    expect(a.exact).toBe('The same');
    expect(a.prefix).toBe('In the beginning was the Word.\n'.slice(-32));
    expect(a.suffix).toBe(' was in the beginning with God.\n');
  });

  it('counts an astral character as one code point', () => {
    const a = makeAnchor(passages, { passageId: 'c', offset: 13 }, { passageId: 'c', offset: 21 });
    expect(a.exact).toBe('λόγος 𝔊.');
    expect(a.suffix).toBe('');
  });
});

describe('relocateAnchor', () => {
  const anchor = makeAnchor(
    passages,
    { passageId: 'b', offset: 20 },
    { passageId: 'b', offset: 29 },
  );

  it('finds the text again after an edit earlier in the passage', () => {
    expect(anchor.exact).toBe('beginning');
    const edited = [
      passages[0],
      { id: 'b', text: 'This same one was in the beginning with God.' },
      passages[2],
    ] as typeof passages;
    const r = relocateAnchor(edited, anchor);
    expect(r).toEqual({
      start: { passageId: 'b', offset: 25 },
      end: { passageId: 'b', offset: 34 },
    });
    expect(resolveAnchorText(edited, r?.start as never, r?.end as never)).toBe('beginning');
  });

  it('uses the context to pick between repeated words', () => {
    // "beginning" also occurs in passage a; the context says b.
    expect(relocateAnchor(passages, anchor)?.start.passageId).toBe('b');
  });

  it('gives up (needs review) when the text is gone or the match is a tie', () => {
    expect(relocateAnchor([{ id: 'x', text: 'nothing here' }], anchor)).toBeNull();
    expect(
      relocateAnchor([{ id: 'x', text: 'word word' }], { exact: 'word', prefix: '', suffix: '' }),
    ).toBeNull();
  });
});

describe('anchorSegments', () => {
  it('splits a multi-passage anchor and keeps overlapping anchors', () => {
    const seg = anchorSegments(passages, [
      { id: 'h1', start: { passageId: 'a', offset: 25 }, end: { passageId: 'b', offset: 3 } },
      { id: 'h2', start: { passageId: 'b', offset: 0 }, end: { passageId: 'b', offset: 8 } },
      { id: 'bm', start: { passageId: 'c', offset: 2 }, end: { passageId: 'c', offset: 2 } },
    ]);
    expect(seg.get('a')).toEqual([{ anchorId: 'h1', start: 25, end: 30 }]);
    expect(seg.get('b')).toEqual([
      { anchorId: 'h1', start: 0, end: 3 },
      { anchorId: 'h2', start: 0, end: 8 },
    ]);
    expect(seg.get('c')).toEqual([{ anchorId: 'bm', start: 2, end: 2 }]);
  });

  it('clips an anchor that starts before the loaded passages', () => {
    const seg = anchorSegments(passages.slice(1), [
      { id: 'h', start: { passageId: 'a', offset: 3 }, end: { passageId: 'b', offset: 4 } },
    ]);
    expect(seg.get('b')).toEqual([{ anchorId: 'h', start: 0, end: 4 }]);
  });
});
