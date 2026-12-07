/**
 * Linking to another of your documents (2.4): choose the document and, if
 * you like, one of its headings. The link shows the document's current title
 * and opens it at that heading.
 */
import { documentHeadings, type Heading } from '@rlw/core';
import type { Editor } from '@tiptap/react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useSession, useStoreQuery } from '../session.ts';

export function LinkDocument({
  editor,
  fromId,
  onClose,
}: {
  editor: Editor;
  fromId: string;
  onClose: () => void;
}) {
  const { store } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const docs = useStoreQuery(() => store.listDocuments(), []) ?? [];
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [block, setBlock] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    setBlock('');
    setHeadings([]);
    if (!chosen) return;
    let alive = true;
    void store.bodyJson(chosen).then((json) => {
      if (alive) setHeadings(documentHeadings(json));
    });
    return () => {
      alive = false;
    };
  }, [store, chosen]);

  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return docs.filter(
      (d) =>
        d.id !== fromId &&
        !d.deleted_at &&
        words.every((w) => `${d.title} ${d.body_text.slice(0, 400)}`.toLowerCase().includes(w)),
    );
  }, [docs, filter, fromId]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const doc = docs.find((d) => d.id === chosen);
    if (!doc) return;
    const heading = headings.find((h) => h.blockId === block)?.text ?? '';
    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: 'docLink',
          attrs: { documentId: doc.id, blockId: block, label: doc.title || 'Untitled', heading },
        },
        { type: 'text', text: ' ' },
      ])
      .run();
    dialog.current?.close();
    // Back to writing where the link went in.
    setTimeout(() => editor.commands.focus(), 0);
  };

  return (
    <dialog
      ref={dialog}
      className="cite-source link-doc"
      onClose={onClose}
      aria-label="Link to a document"
    >
      <form onSubmit={submit}>
        <h2>Link to another document</h2>
        <fieldset>
          <legend>Document</legend>
          <input
            type="search"
            placeholder="Find by title or words"
            aria-label="Find a document"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <ul className="source-list">
            {shown.map((d) => (
              <li key={d.id}>
                <label>
                  <input
                    type="radio"
                    name="doc"
                    checked={chosen === d.id}
                    onChange={() => setChosen(d.id)}
                  />{' '}
                  {d.title || 'Untitled'}
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="muted">No other documents match.</li>}
          </ul>
        </fieldset>
        {chosen && headings.length > 0 && (
          <label className="cite-field">
            <span>Go to</span>
            <select
              aria-label="Go to heading"
              value={block}
              onChange={(e) => setBlock(e.target.value)}
            >
              <option value="">The whole document</option>
              {headings.map((h) => (
                <option key={h.blockId} value={h.blockId}>
                  {'  '.repeat(Math.max(0, h.level - 1))}
                  {h.text}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="dialog-actions">
          <button type="submit" disabled={!chosen}>
            Insert link
          </button>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
