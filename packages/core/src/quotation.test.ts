import { describe, expect, it } from 'vitest';
import { compareQuotation, quotationsInDoc } from './quotation.ts';

const src = 'For God so loved the world, that he gave his only begotten Son.';

describe('compareQuotation', () => {
  it('accepts the same words with different spacing and quote marks', () => {
    expect(
      compareQuotation(
        'For God so  loved the world,\nthat he gave',
        'For God so loved the world, that he gave',
      ),
    ).toBe('exact');
    expect(compareQuotation('“grace” is “free”', '"grace" is "free"')).toBe('exact');
  });
  it('flags shortened or bracketed quotations for review when the rest is the source’s', () => {
    expect(compareQuotation('For God so loved the world … his only begotten Son.', src)).toBe(
      'adapted',
    );
    expect(compareQuotation('[He] gave his only begotten Son.', src)).toBe('adapted');
    expect(compareQuotation('For God so loved . . . his only begotten Son', src)).toBe('adapted');
  });
  it('catches changed words, also around an ellipsis', () => {
    expect(compareQuotation('For God so loved the whole world', src)).toBe('changed');
    expect(compareQuotation('For God so cherished … Son.', src)).toBe('changed');
    expect(compareQuotation('his only Son … For God', src)).toBe('changed');
  });
  it('reports missing words', () => {
    expect(compareQuotation(null, src)).toBe('missing');
    expect(compareQuotation('  ', src)).toBe('missing');
  });
});

describe('quotationsInDoc', () => {
  const cite = (id: string) => ({ type: 'citation', attrs: { citationId: id } });
  it('finds inline and block quotations next to citations', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'As John says, “For God so loved the world,”' },
            cite('a'),
            { type: 'text', text: ' and see ' },
            cite('b'),
          ],
        },
        {
          type: 'blockquote',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'First line.' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Second line.' }, cite('c')] },
          ],
        },
      ],
    };
    expect(quotationsInDoc(doc)).toEqual([
      { citationId: 'a', text: 'For God so loved the world,' },
      { citationId: 'b', text: null },
      { citationId: 'c', text: 'First line.\nSecond line.' },
    ]);
  });
});
