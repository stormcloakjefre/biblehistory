import { describe, expect, it } from 'vitest';
import { blockText, documentHeadings, documentRefs } from './links.ts';
import { proseMirrorToMarkdown } from './markdown.ts';
import { type PMNode, proseMirrorText } from './ydoc.ts';

const link = (documentId: string, blockId = '', label = 'Other'): PMNode => ({
  type: 'docLink',
  attrs: { documentId, blockId, label },
});
const doc: PMNode = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2, blockId: 'h1' },
      content: [{ type: 'text', text: 'The  Word' }],
    },
    {
      type: 'paragraph',
      attrs: { blockId: 'p1' },
      content: [
        { type: 'text', text: 'See ' },
        link('d2'),
        { type: 'text', text: ' and ' },
        link('d2', 'b7', 'Other, intro'),
        { type: 'citation', attrs: { citationId: 'c1' } },
        link('d2'),
      ],
    },
    {
      type: 'blockquote',
      content: [
        { type: 'paragraph', content: [{ type: 'citation', attrs: { citationId: 'c1' } }] },
      ],
    },
    { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'No id' }] },
  ],
};

describe('documentRefs', () => {
  it('lists each link target once and counts citations', () => {
    const r = documentRefs(doc);
    expect(r.links).toEqual([
      { documentId: 'd2', blockId: '' },
      { documentId: 'd2', blockId: 'b7' },
    ]);
    expect([...r.citations]).toEqual([['c1', 2]]);
  });
  it('ignores links without a target', () => {
    expect(documentRefs({ type: 'doc', content: [link('')] }).links).toEqual([]);
  });
});

describe('headings and blocks', () => {
  it('lists headings that have block ids', () => {
    expect(documentHeadings(doc)).toEqual([{ blockId: 'h1', level: 2, text: 'The Word' }]);
  });
  it('finds a block by id', () => {
    expect(blockText(doc, 'h1')).toBe('The Word');
    expect(blockText(doc, 'gone')).toBe('');
  });
});

describe('links in text and Markdown', () => {
  it('reads as the stored label in plain text', () => {
    expect(proseMirrorText(doc).split('\n')[1]).toBe('See Other and Other, introOther');
  });
  it('becomes a Markdown link with the current title', () => {
    const md = proseMirrorToMarkdown(doc, {
      docTitle: (id) => (id === 'd2' ? 'Renamed [draft]' : null),
      docHref: (id, b) => `${id}.md${b ? `#${b}` : ''}`,
    });
    expect(md).toContain('See [Renamed \\[draft\\]](d2.md) and [Renamed \\[draft\\]](d2.md#b7)');
  });
  it('keeps the text alone without a place to link to', () => {
    expect(proseMirrorToMarkdown(doc)).toContain('See Other and Other, intro');
  });
});
