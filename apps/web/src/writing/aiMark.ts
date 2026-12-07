/**
 * Text that came from Ask (4.2): kept marked as written by AI (provenance
 * "ai") once inserted into a document, so it stays recognisable until the
 * writer rewrites it in their own words (architecture §6.7).
 */
import { Mark } from '@tiptap/core';

export const AiTextMark = Mark.create({
  name: 'aiText',
  inclusive: false,
  addAttributes() {
    return { provenance: { default: 'ai' } };
  },
  parseHTML() {
    return [{ tag: 'span[data-provenance="ai"]' }];
  },
  renderHTML() {
    return ['span', { 'data-provenance': 'ai', class: 'ai-text', title: 'Written by AI (Ask)' }, 0];
  },
});
