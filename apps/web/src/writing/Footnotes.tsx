/**
 * The notes of a document, numbered in the order its citations appear. Each
 * opens its passage in the reader (library citations) or can be corrected
 * (sources outside the library).
 */
import { type PMNode, quotationsInDoc } from '@rlw/core';
import { type Editor, useEditorState } from '@tiptap/react';
import { useState } from 'react';
import type { Citation } from '../local/study.ts';
import { openInReader } from '../reader/navigate.ts';
import { useSession } from '../session.ts';
import { CiteSource } from './CiteSource.tsx';
import { canCheck, checks, quotationMatch } from './checks.ts';
import { type Footnote, Runs, useFootnotes } from './citations.tsx';

const KIND: Record<string, string> = {
  quotation: 'Quotation',
  paraphrase: 'Paraphrase',
  reference: 'Reference',
};

export function Footnotes({ editor, focus }: { editor: Editor; focus: number | null }) {
  // Each citation in reading order, with the quoted words beside it.
  const found = useEditorState({
    editor,
    selector: ({ editor: e }) => JSON.stringify(quotationsInDoc(e.getJSON() as PMNode)),
  });
  const quoted: { citationId: string; text: string | null }[] = JSON.parse(found || '[]');
  const ids = quoted.map((q) => q.citationId);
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
                  inText={quoted[i]?.text ?? null}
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
  inText,
  onOpen,
  onEdit,
  onRemove,
}: {
  note: Footnote;
  inText: string | null;
  onOpen: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { store } = useSession();
  const c = note.citation;
  const match = quotationMatch(c, inText);
  const list = checks(c, match);
  return (
    <span className="note-actions">
      <span className="note-kind">
        {KIND[c.kind]}
        {c.source_id ? ' · outside the library' : ''}
      </span>
      <span className="note-checks">
        {list.map((x) => (
          <span key={x.text} className={`cstate cstate-${x.tone}`}>
            {x.text}
          </span>
        ))}
      </span>
      {c.verification === 'verified' ? (
        <button
          type="button"
          className="quiet note-btn"
          onClick={() => void store.study.setChecked(c.id, false)}
        >
          Unmark
        </button>
      ) : (
        <button
          type="button"
          className="note-btn"
          disabled={!canCheck(c, match)}
          title={
            canCheck(c, match)
              ? 'You have compared this with the source and it is right'
              : 'Fix the quotation, or cite the passage again, before marking it checked'
          }
          onClick={() => void store.study.setChecked(c.id, true)}
        >
          Mark checked
        </button>
      )}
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
