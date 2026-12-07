import Collaboration from '@tiptap/extension-collaboration';
import Placeholder from '@tiptap/extension-placeholder';
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { downloadMarkdown } from '../export/ExportDialog.tsx';
import { DOCUMENT_KINDS, type DocumentKind, STATUSES, type Status } from '../local/store.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { setActiveEditor } from './activeEditor.ts';
import { AiTextMark } from './aiMark.ts';
import { Backlinks } from './Backlinks.tsx';
import { BlockIds } from './blockIds.ts';
import { CiteSource } from './CiteSource.tsx';
import { CitationNode } from './citationNode.ts';
import { KIND_LABELS } from './DocumentList.tsx';
import { DocLinkNode, FlashBlock, openDocument, revealBlock } from './docLinks.ts';
import { Footnotes } from './Footnotes.tsx';
import { LinkDocument } from './LinkDocument.tsx';
import { Present } from './Present.tsx';
import { Suggestions } from './Suggestions.tsx';
import { Versions } from './Versions.tsx';

export const NOTE_KIND_LABELS: Record<string, string> = {
  observation: 'Observation',
  question: 'Question',
  argument: 'Argument',
  interpretation: 'Interpretation',
  connection: 'Connection',
  quotation: 'Quotation',
  idea: 'Idea',
};

export const STATUS_LABELS: Record<Status, string> = {
  idea: 'Idea',
  researching: 'Researching',
  drafting: 'Drafting',
  revising: 'Revising',
  complete: 'Complete',
  archived: 'Archived',
};

export function DocumentEditor({
  id,
  block,
  onClose,
}: {
  id: string;
  /** A block to scroll to once the body is shown (opened from a link). */
  block?: string;
  onClose: () => void;
}) {
  const { store } = useSession();
  const meta = useStoreQuery(() => store.getDocument(id), [id]);
  const [body, setBody] = useState<Y.Doc | null>(null);
  const [versions, setVersions] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const projects = useStoreQuery(() => store.study.projects(), []) ?? [];
  const memberOf =
    useStoreQuery(
      () =>
        store.study
          .placements()
          .then((all) => [
            ...new Set(all.filter((p) => p.document_id === id).map((p) => p.project_id)),
          ]),
      [id],
    ) ?? [];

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
        {meta.kind === 'note' && (
          <select
            aria-label="Note kind"
            value={meta.note_kind ?? ''}
            onChange={(e) => void store.updateMeta(id, { note_kind: e.target.value || null })}
          >
            <option value="">Any kind of note</option>
            {Object.entries(NOTE_KIND_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        )}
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
        <select
          aria-label="Add to a project"
          value=""
          title={
            memberOf.length
              ? `In: ${memberOf.map((p) => projects.find((x) => x.id === p)?.title).join(', ')}`
              : 'Not in a project'
          }
          onChange={async (e) => {
            let target = e.target.value;
            if (!target) return;
            if (target === '__new__') {
              const name = window.prompt(
                'Name of the new project (a sermon series, a book, a study…)',
              );
              if (!name?.trim()) return;
              target = await store.study.createProject(name);
            }
            await store.study.addToProject(target, { document_id: id });
          }}
        >
          <option value="">
            {memberOf.length
              ? `In ${memberOf.length === 1 ? (projects.find((x) => x.id === memberOf[0])?.title ?? '1 project') : `${memberOf.length} projects`}`
              : 'Add to a project…'}
          </option>
          {projects
            .filter((p) => !memberOf.includes(p.id))
            .map((p) => (
              <option key={p.id} value={p.id}>
                Add to: {p.title}
              </option>
            ))}
          <option value="__new__">New project…</option>
        </select>
        <span className="spacer" />
        <button type="button" className="present-btn" onClick={() => setPresenting(true)}>
          Present
        </button>
        <button
          type="button"
          className="quiet"
          title="Download as Markdown"
          onClick={() => void downloadMarkdown(store, id, meta.title)}
        >
          .md
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={versions}
          onClick={() => setVersions(!versions)}
        >
          Versions
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={suggesting}
          onClick={() => setSuggesting(!suggesting)}
          title="Passages in the library related to what you are writing"
        >
          Sources
        </button>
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
      {suggesting && <Suggestions docId={id} onClose={() => setSuggesting(false)} />}
      <TitleField id={id} title={meta.title} />
      <Body
        doc={body}
        docId={id}
        block={block}
        versions={versions}
        onCloseVersions={() => setVersions(false)}
      />
      {presenting && (
        <Present doc={body} docId={id} title={meta.title} onExit={() => setPresenting(false)} />
      )}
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

function Body({
  doc,
  docId,
  block,
  versions,
  onCloseVersions,
}: {
  doc: Y.Doc;
  docId: string;
  block?: string;
  versions: boolean;
  onCloseVersions: () => void;
}) {
  const editor = useEditor(
    {
      extensions: [
        // Undo and redo come from the Yjs undo manager instead (Collaboration).
        StarterKit.configure({ undoRedo: false }),
        Collaboration.configure({ document: doc }),
        Placeholder.configure({ placeholder: 'Start writing…' }),
        BlockIds,
        CitationNode,
        DocLinkNode,
        AiTextMark,
        FlashBlock,
      ],
      editorProps: { attributes: { class: 'prose', 'aria-label': 'Body' } },
    },
    [doc],
  );
  // The reader inserts citations into the open document.
  useEffect(() => {
    if (!editor) return;
    setActiveEditor(editor);
    return () => setActiveEditor(null);
  }, [editor]);
  // Opened from a link to one of its headings: go there once the text is shown.
  useEffect(() => {
    if (!editor || !block) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (revealBlock(editor.view, block) || ++tries > 20) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [editor, block]);
  const [focus, setFocus] = useState<number | null>(null);
  if (!editor) return null;
  /** Tapping a footnote number shows its note; tapping a link opens its document. */
  const onClick = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest<HTMLElement>('a.doclink');
    if (link?.dataset.doc) {
      e.preventDefault();
      openDocument({ documentId: link.dataset.doc, blockId: link.dataset.block ?? '' });
      return;
    }
    const sup = (e.target as HTMLElement).closest('sup.cite');
    if (!sup) return;
    const all = [...editor.view.dom.querySelectorAll('sup.cite')];
    const n = all.indexOf(sup);
    setFocus(n);
    document
      .getElementById(`note-${n + 1}`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  return (
    <>
      <Toolbar editor={editor} docId={docId} />
      {versions && <Versions docId={docId} editor={editor} onClose={onCloseVersions} />}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: footnote numbers are reachable from the notes list too */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div onClick={onClick}>
        <EditorContent editor={editor} />
      </div>
      <Footnotes editor={editor} focus={focus} />
      <Backlinks docId={docId} />
    </>
  );
}

/** Formatting, with large enough targets for a finger on the iPad. */
function Toolbar({ editor, docId }: { editor: Editor; docId: string }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullets: e.isActive('bulletList'),
      numbers: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
    }),
  });
  const chain = () => editor.chain().focus();
  const buttons: [string, string, boolean, () => void][] = [
    ['B', 'Bold', state.bold, () => chain().toggleBold().run()],
    ['I', 'Italic', state.italic, () => chain().toggleItalic().run()],
    ['H2', 'Heading', state.h2, () => chain().toggleHeading({ level: 2 }).run()],
    ['H3', 'Subheading', state.h3, () => chain().toggleHeading({ level: 3 }).run()],
    ['•', 'Bulleted list', state.bullets, () => chain().toggleBulletList().run()],
    ['1.', 'Numbered list', state.numbers, () => chain().toggleOrderedList().run()],
    ['“', 'Quotation', state.quote, () => chain().toggleBlockquote().run()],
  ];
  const [citing, setCiting] = useState(false);
  const [linking, setLinking] = useState(false);
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {buttons.map(([text, label, active, run]) => (
        <button
          key={label}
          type="button"
          className={`tool tool-${label.split(' ')[0]?.toLowerCase()}`}
          aria-label={label}
          title={label}
          aria-pressed={active}
          onMouseDown={(e) => e.preventDefault()}
          onClick={run}
        >
          {text}
        </button>
      ))}
      <button
        type="button"
        className="tool tool-cite"
        title="Cite a book, article, web page or sermon that is not in the library"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setCiting(true)}
      >
        Cite source…
      </button>
      <button
        type="button"
        className="tool tool-link"
        title="Link to another of your documents"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setLinking(true)}
      >
        Link…
      </button>
      {citing && <CiteSource editor={editor} onClose={() => setCiting(false)} />}
      {linking && <LinkDocument editor={editor} fromId={docId} onClose={() => setLinking(false)} />}
    </div>
  );
}
