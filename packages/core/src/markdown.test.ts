import { describe, expect, it } from 'vitest';
import { proseMirrorToMarkdown } from './markdown.ts';
import type { PMNode } from './ydoc.ts';

const t = (text: string, ...marks: string[]): PMNode => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: PMNode[]): PMNode => ({ type: 'paragraph', content });

describe('proseMirrorToMarkdown', () => {
  it('writes headings, paragraphs and inline formatting', () => {
    const doc: PMNode = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [t('The Word')] },
        p(t('In the '), t('beginning ', 'italic'), t('was the '), t('Word', 'bold'), t('.')),
        p(t('See '), {
          type: 'text',
          text: 'the text',
          marks: [{ type: 'link', attrs: { href: 'https://example.org/a b' } }],
        }),
      ],
    };
    expect(proseMirrorToMarkdown(doc)).toBe(
      '## The Word\n\nIn the *beginning* was the **Word**.\n\nSee [the text](https://example.org/a%20b)\n',
    );
  });

  it('writes lists and quotations, nested', () => {
    const li = (...c: PMNode[]): PMNode => ({ type: 'listItem', content: c });
    const doc: PMNode = {
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: { start: 1 },
          content: [
            li(p(t('Creation'))),
            li(p(t('Fall')), { type: 'bulletList', content: [li(p(t('Genesis 3')))] }),
          ],
        },
        { type: 'blockquote', content: [p(t('Do whatever he tells you.')), p(t('John 2:5'))] },
      ],
    };
    expect(proseMirrorToMarkdown(doc)).toBe(
      '1. Creation\n2. Fall\n   - Genesis 3\n\n> Do whatever he tells you.\n>\n> John 2:5\n',
    );
  });

  it('keeps text that looks like Markdown as text', () => {
    const doc: PMNode = {
      type: 'doc',
      content: [
        p(t('# not a heading')),
        p(t('1. not a list, *not* emphasis')),
        p(t('a'), { type: 'hardBreak' }, t('b')),
      ],
    };
    expect(proseMirrorToMarkdown(doc)).toBe(
      '\\# not a heading\n\n1\\. not a list, \\*not\\* emphasis\n\na  \nb\n',
    );
  });

  it('writes an empty document as nothing', () => {
    expect(proseMirrorToMarkdown({ type: 'doc', content: [] })).toBe('');
  });
});
