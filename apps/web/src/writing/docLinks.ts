/**
 * Links between your documents (milestone 2.4).
 *
 * `docLink` is an inline node holding the target document's id, optionally a
 * block in it (a heading), and the title when the link was made. It shows the
 * target's current title, so renaming a document never leaves stale links;
 * a link to a deleted document shows its old title, struck through.
 *
 * Opening a document from a link (or a backlink) goes through a small event
 * bus, like the reader's: the writing pane opens it and the editor scrolls to
 * the block and flashes it.
 */
import { Extension, Node } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

// ------------------------------------------------------------------ titles
type Title = { title: string; deleted: boolean };
const titles = new Map<string, Title>();
const watchers = new Set<() => void>();

/** Called with the document list whenever it changes. */
export function setDocumentTitles(
  docs: { id: string; title: string; deleted_at: string | null }[],
) {
  titles.clear();
  for (const d of docs) titles.set(d.id, { title: d.title, deleted: Boolean(d.deleted_at) });
  for (const w of watchers) w();
}
export const documentTitle = (id: string) => titles.get(id);

// -------------------------------------------------------------- navigation
export interface DocTarget {
  documentId: string;
  blockId: string;
}
const bus = new EventTarget();
export function openDocument(target: DocTarget) {
  bus.dispatchEvent(new CustomEvent<DocTarget>('open', { detail: target }));
}
export function onOpenDocument(handler: (t: DocTarget) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<DocTarget>).detail);
  bus.addEventListener('open', listener);
  return () => bus.removeEventListener('open', listener);
}

// The editor redraws its own elements, so the flash is a decoration, not a class.
const flashKey = new PluginKey<DecorationSet>('flashBlock');

/** Lets revealBlock flash a block for a moment. */
export const FlashBlock = Extension.create({
  name: 'flashBlock',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: flashKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const meta = tr.getMeta(flashKey) as { from: number; to: number } | null | undefined;
            if (meta === null) return DecorationSet.empty;
            if (meta)
              return DecorationSet.create(tr.doc, [
                Decoration.node(meta.from, meta.to, { class: 'flash' }),
              ]);
            return set.map(tr.mapping, tr.doc);
          },
        },
        props: { decorations: (state) => flashKey.getState(state) },
      }),
    ];
  },
});

/** Scroll to a block in the open editor and flash it; false if it isn't there (yet). */
export function revealBlock(view: EditorView, blockId: string): boolean {
  let found: { from: number; to: number } | null = null;
  view.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs.blockId === blockId) {
      found = { from: pos, to: pos + node.nodeSize };
      return false;
    }
    return true;
  });
  if (!found) return false;
  const { from, to } = found;
  view.dispatch(view.state.tr.setMeta(flashKey, { from, to }).setMeta('addToHistory', false));
  (view.nodeDOM(from) as HTMLElement | null)?.scrollIntoView({
    block: 'center',
    behavior: 'smooth',
  });
  setTimeout(() => {
    if (!view.isDestroyed)
      view.dispatch(view.state.tr.setMeta(flashKey, null).setMeta('addToHistory', false));
  }, 1700);
  return true;
}

// -------------------------------------------------------------------- node
function linkText(attrs: Record<string, unknown>, heading?: string) {
  const t = documentTitle(String(attrs.documentId ?? ''));
  const title = t ? t.title || 'Untitled' : String(attrs.label || 'Untitled');
  return { text: heading ? `${title} › ${heading}` : title, gone: !t || t.deleted };
}

export const DocLinkNode = Node.create({
  name: 'docLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      documentId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-doc'),
        renderHTML: (a) => ({ 'data-doc': a.documentId }),
      },
      blockId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-block') ?? '',
        renderHTML: (a) => (a.blockId ? { 'data-block': a.blockId } : {}),
      },
      /** The title (and heading) when the link was made: the fallback text. */
      label: {
        default: '',
        parseHTML: (el) => el.textContent ?? '',
        renderHTML: () => ({}),
      },
      /** The heading's text when the link was made, if it points at one. */
      heading: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-heading') ?? '',
        renderHTML: (a) => (a.heading ? { 'data-heading': a.heading } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'a[data-doc]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'a',
      { ...HTMLAttributes, class: 'doclink' },
      linkText(node.attrs, node.attrs.heading).text,
    ];
  },

  renderText({ node }) {
    return linkText(node.attrs, node.attrs.heading).text;
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('a');
      dom.className = 'doclink';
      dom.setAttribute('role', 'link');
      dom.dataset.doc = String(node.attrs.documentId ?? '');
      if (node.attrs.blockId) dom.dataset.block = String(node.attrs.blockId);
      const draw = () => {
        const { text, gone } = linkText(node.attrs, node.attrs.heading);
        dom.textContent = text;
        dom.classList.toggle('gone', gone);
        dom.title = gone ? 'This document has been deleted' : 'Open this document';
      };
      draw();
      watchers.add(draw);
      return { dom, destroy: () => watchers.delete(draw) };
    };
  },
});
