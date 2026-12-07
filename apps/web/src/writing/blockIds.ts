/**
 * Every paragraph, heading, quotation and list item gets a stable id
 * (`data-block-id`), kept through edits and synced with the body. Links from
 * other documents and citations point at a block by this id
 * (writing.document_link.to_block_id), so they survive text moving around.
 *
 * Ids are added after any change that leaves a block without one, or with one
 * that another block already has (a split paragraph copies its attributes).
 */

import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Extension } from '@tiptap/react';

const TYPES = ['paragraph', 'heading', 'blockquote', 'listItem', 'codeBlock'];

const newId = () => crypto.randomUUID().slice(0, 8);

export const BlockIds = Extension.create({
  name: 'blockIds',

  addGlobalAttributes() {
    return [
      {
        types: TYPES,
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute('data-block-id'),
            renderHTML: (attrs) => (attrs.blockId ? { 'data-block-id': attrs.blockId } : {}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockIds'),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const seen = new Set<string>();
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (!TYPES.includes(node.type.name)) return;
            const id = node.attrs.blockId as string | null;
            if (id && !seen.has(id)) {
              seen.add(id);
              return;
            }
            const fresh = newId();
            seen.add(fresh);
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: fresh });
          });
          if (!tr.docChanged) return null;
          // Not an edit of the user's: keep it out of undo history.
          return tr.setMeta('addToHistory', false);
        },
      }),
    ];
  },
});
