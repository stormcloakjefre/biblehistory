/**
 * The document open in the writing pane, so the reader can insert a
 * citation into it ("Quote", "Cite" and "Paraphrase" on a selection).
 */
import type { CitationKind } from '@rlw/core';
import type { Editor } from '@tiptap/react';
import { useSyncExternalStore } from 'react';

let current: Editor | null = null;
const listeners = new Set<() => void>();

export function setActiveEditor(editor: Editor | null) {
  current = editor;
  for (const l of listeners) l();
}
export const getActiveEditor = () => current;

export function useActiveEditor(): Editor | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Long or multi-paragraph quotations go in a block quote; short ones run in the text. */
export const isBlockQuotation = (text: string) => text.includes('\n') || text.length > 280;

/**
 * Insert a citation where the cursor is. A quotation brings its words: the
 * exact text cited, never retyped.
 */
export function insertCitation(
  editor: Editor,
  citationId: string,
  kind: CitationKind,
  quoted: string | null,
) {
  const node = { type: 'citation', attrs: { citationId } };
  const chain = editor.chain().focus();
  if (kind !== 'quotation' || !quoted) {
    chain.insertContent([node, { type: 'text', text: ' ' }]).run();
    return;
  }
  if (isBlockQuotation(quoted)) {
    const paras = quoted.split(/\n+/).filter((p) => p.trim());
    chain
      .insertContent({
        type: 'blockquote',
        content: paras.map((p, i) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: p }, ...(i === paras.length - 1 ? [node] : [])],
        })),
      })
      .run();
    return;
  }
  chain
    .insertContent([{ type: 'text', text: `“${quoted}”` }, node, { type: 'text', text: ' ' }])
    .run();
}
