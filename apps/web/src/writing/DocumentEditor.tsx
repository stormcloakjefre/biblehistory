import Collaboration from '@tiptap/extension-collaboration';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { DOCUMENT_KINDS, type DocumentKind, STATUSES, type Status } from '../local/store.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { KIND_LABELS } from './DocumentList.tsx';

const STATUS_LABELS: Record<Status, string> = {
  idea: 'Idea',
  researching: 'Researching',
  drafting: 'Drafting',
  revising: 'Revising',
  complete: 'Complete',
  archived: 'Archived',
};

export function DocumentEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { store } = useSession();
  const meta = useStoreQuery(() => store.getDocument(id), [id]);
  const [body, setBody] = useState<Y.Doc | null>(null);

  useEffect(() => {
    let alive = true;
    void store.openBody(id).then((doc) => {
      if (alive) setBody(doc);
      else void store.closeBody(id);
    });
    return () => {
      alive = false;
      void store.closeBody(id);
    };
  }, [store, id]);

  // A document deleted on another device disappears here too.
  useEffect(() => {
    if (meta === undefined) return;
    if (meta === null || meta.deleted_at) onClose();
  }, [meta, onClose]);

  if (!meta || !body) return <div className="editor muted">Opening…</div>;

  return (
    <article className="editor">
      <div className="editor-bar">
        <button
          type="button"
          className="quiet back"
          onClick={onClose}
          aria-label="Back to the list"
        >
          ‹ All writing
        </button>
        <select
          aria-label="Kind"
          value={meta.kind}
          onChange={(e) => void store.updateMeta(id, { kind: e.target.value as DocumentKind })}
        >
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <select
          aria-label="Status"
          value={meta.status}
          onChange={(e) => void store.updateMeta(id, { status: e.target.value as Status })}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button
          type="button"
          className="quiet"
          onClick={() => {
            if (window.confirm(`Delete “${meta.title || 'Untitled'}”?`)) {
              void store.updateMeta(id, { deleted_at: new Date().toISOString() });
              onClose();
            }
          }}
        >
          Delete
        </button>
      </div>
      <TitleField id={id} title={meta.title} />
      <Body doc={body} />
    </article>
  );
}

/** Saves the title as you type (debounced), without fighting the cursor. */
function TitleField({ id, title }: { id: string; title: string }) {
  const { store } = useSession();
  const [value, setValue] = useState(title);
  const editing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Take titles that arrive from another device, unless you are typing.
  useEffect(() => {
    if (!editing.current) setValue(title);
  }, [title]);

  const save = (next: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      editing.current = false;
      void store.updateMeta(id, { title: next });
    }, 400);
  };

  return (
    <input
      className="title"
      aria-label="Title"
      placeholder="Untitled"
      value={value}
      onChange={(e) => {
        editing.current = true;
        setValue(e.target.value);
        save(e.target.value);
      }}
      onBlur={() => {
        if (editing.current) {
          clearTimeout(timer.current);
          editing.current = false;
          void store.updateMeta(id, { title: value });
        }
      }}
    />
  );
}

function Body({ doc }: { doc: Y.Doc }) {
  const editor = useEditor(
    {
      extensions: [
        // Undo and redo come from the Yjs undo manager instead (Collaboration).
        StarterKit.configure({ undoRedo: false }),
        Collaboration.configure({ document: doc }),
        Placeholder.configure({ placeholder: 'Start writing…' }),
      ],
      editorProps: { attributes: { class: 'prose', 'aria-label': 'Body' } },
    },
    [doc],
  );
  return <EditorContent editor={editor} />;
}
