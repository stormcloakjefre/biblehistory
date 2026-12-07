/**
 * A citation in a document (architecture §6.5): an inline node that holds
 * only the citation's id. It shows as a footnote number; the numbers come
 * from the order of citations in the document (a CSS counter, and the
 * footnote list under the editor), so they are never stored.
 */
import { Node } from '@tiptap/core';

export const CitationNode = Node.create({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      citationId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-citation'),
        renderHTML: (attrs) => ({ 'data-citation': attrs.citationId }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'sup[data-citation]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['sup', { ...HTMLAttributes, class: 'cite', role: 'button', tabindex: '-1' }];
  },

  renderText() {
    return '';
  },
});

/** The citation ids of a document, in reading order (one entry per occurrence). */
export function citationOrder(doc: {
  descendants: (f: (n: { type: { name: string }; attrs: Record<string, unknown> }) => void) => void;
}): string[] {
  const ids: string[] = [];
  doc.descendants((n) => {
    if (n.type.name === 'citation' && typeof n.attrs.citationId === 'string')
      ids.push(n.attrs.citationId);
  });
  return ids;
}
