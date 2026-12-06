import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  fromBase64,
  hasUnseenEdits,
  proseMirrorText,
  toBase64,
  ydocToProseMirror,
} from './ydoc.ts';

function sermon() {
  const doc = new Y.Doc();
  const body = doc.getXmlFragment('default');
  const h = new Y.XmlElement('heading');
  h.setAttribute('level', 2 as unknown as string);
  const ht = new Y.XmlText();
  ht.insert(0, 'In the beginning');
  h.insert(0, [ht]);
  const p = new Y.XmlElement('paragraph');
  const pt = new Y.XmlText();
  pt.insert(0, 'The Word was with God.');
  pt.format(4, 4, { bold: {} });
  pt.format(13, 9, { link: { href: 'https://example.org' } });
  p.insert(0, [pt]);
  body.insert(0, [h, p, new Y.XmlElement('paragraph')]);
  return doc;
}

describe('ydocToProseMirror', () => {
  it('projects elements, attributes and marks', () => {
    expect(ydocToProseMirror(sermon())).toEqual({
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'In the beginning' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'The ' },
            { type: 'text', text: 'Word', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' was ' },
            {
              type: 'text',
              text: 'with God.',
              marks: [{ type: 'link', attrs: { href: 'https://example.org' } }],
            },
          ],
        },
        { type: 'paragraph' },
      ],
    });
  });

  it('gives one line of plain text per block', () => {
    expect(proseMirrorText(ydocToProseMirror(sermon()))).toBe(
      'In the beginning\nThe Word was with God.',
    );
  });
});

describe('hasUnseenEdits', () => {
  it('is false for a device that is up to date, true once the server moves on', () => {
    const server = sermon();
    const device = new Y.Doc();
    Y.applyUpdate(device, Y.encodeStateAsUpdate(server));
    expect(hasUnseenEdits(server, Y.encodeStateVector(device))).toBe(false);

    server.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')]);
    expect(hasUnseenEdits(server, Y.encodeStateVector(device))).toBe(true);
  });
});

it('round-trips base64, including large updates', () => {
  const bytes = new Uint8Array(200_000).map((_, i) => i % 256);
  expect(fromBase64(toBase64(bytes))).toEqual(bytes);
});
