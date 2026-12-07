/**
 * The notes of a document, numbered in the order its citations appear. Each
 * opens its passage in the reader (library citations) or can be corrected
 * (sources outside the library).
 */
import { type Editor, useEditorState } from '@tiptap/react';
import { useState } from 'react';
import type { Citation } from '../local/study.ts';
import { openInReader } from '../reader/navigate.ts';
import { useSession } from '../session.ts';
import { CiteSource } from './CiteSource.tsx';
import { citationOrder } from './citationNode.ts';
import { type Footnote, Runs, useFootnotes } from './citations.tsx';

const KIND: Record<string, string> = {
  quotation: 'Quotation',
  paraphrase: 'Paraphrase',
  reference: 'Reference',
};

export function Footnotes({ editor, focus }: { editor: Editor; focus: number | null }) {
  const order = useEditorState({
    editor,
    selector: ({ editor: e }) => citationOrder(e.state.doc).join(','),
  });
  const ids = order ? order.split(',') : [];
  const notes = useFootnotes(ids);
  const [editing, setEditing] = useState<Citation | null>(null);
  const [editingLibrary, setEditingLibrary] = useState<string | null>(null);
  if (!ids.length) return null;

  /** Take the n-th citation out of the text (the citation record stays for history). */
  const remove = (n: number) => {
    let seen = 0;
    let at: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (at || node.type.name !== 'citation') return;
      if (seen++ === n) at = { from: pos, to: pos + node.nodeSize };
    });
    if (at) editor.chain().focus().deleteRange(at).run();
  };

  return (
    <section className="footnotes" aria-label="Notes">
      <h3>Notes</h3>
      <ol>
        {ids.map((id, i) => {
          const f = notes?.get(id);
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: one entry per occurrence, in order
              key={`${id}:${i}`}
              id={`note-${i + 1}`}
              className={focus === i ? 'focused' : undefined}
            >
              {f ? <Runs runs={f.runs} /> : <span className="muted">…</span>}
              {f && (
                <NoteActions
                  note={f}
                  onOpen={() =>
                    f.citation.edition_id &&
                    openInReader({
                      editionId: f.citation.edition_id,
                      sectionId: f.citation.section_id,
                      passageId: f.citation.start_passage_id,
                    })
                  }
                  onEdit={() =>
                    f.citation.source_id ? setEditing(f.citation) : setEditingLibrary(f.citation.id)
                  }
                  onRemove={() => remove(i)}
                />
              )}
              {f && editingLibrary === id && (
                <LibraryNoteForm note={f} onDone={() => setEditingLibrary(null)} />
              )}
            </li>
          );
        })}
      </ol>
      {editing && <CiteSource editor={null} citation={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function NoteActions({
  note,
  onOpen,
  onEdit,
  onRemove,
}: {
  note: Footnote;
  onOpen: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const c = note.citation;
  return (
    <span className="note-actions">
      <span className="note-kind">
        {KIND[c.kind]}
        {c.source_id ? ' · outside the library' : ''}
        {c.verification === 'needs_verification' ? ' · check against the source' : ''}
        {c.anchor_status && c.anchor_status !== 'ok' ? ' · the source text has changed' : ''}
      </span>
      {c.anchor_id && (
        <button type="button" className="quiet note-btn" onClick={onOpen}>
          Open source
        </button>
      )}
      <button type="button" className="quiet note-btn" onClick={onEdit}>
        Edit
      </button>
      <button type="button" className="quiet note-btn" onClick={onRemove}>
        Remove
      </button>
    </span>
  );
}

/** For a library citation only the wording around it changes: never the passage. */
function LibraryNoteForm({ note, onDone }: { note: Footnote; onDone: () => void }) {
  const { store } = useSession();
  const c = note.citation;
  const [leadIn, setLeadIn] = useState(c.lead_in ?? '');
  const [locator, setLocator] = useState(c.locator ?? '');
  const [comment, setComment] = useState(c.comment ?? '');
  return (
    <form
      className="note-form"
      onSubmit={async (e) => {
        e.preventDefault();
        await store.study.updateCitation(c.id, {
          lead_in: leadIn.trim() || null,
          locator: locator.trim() || null,
          comment: comment.trim() || null,
        });
        onDone();
      }}
    >
      <label>
        Lead-in{' '}
        <select value={leadIn} onChange={(e) => setLeadIn(e.target.value)}>
          <option value="">None</option>
          <option value="See">See</option>
          <option value="See also">See also</option>
          <option value="Cf.">Cf.</option>
        </select>
      </label>
      <label>
        Added detail <input value={locator} onChange={(e) => setLocator(e.target.value)} />
      </label>
      <label>
        Comment{' '}
        <input
          value={comment}
          placeholder="emphasis added"
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <button type="submit" className="note-btn">
        Save
      </button>
      <button type="button" className="quiet note-btn" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}
