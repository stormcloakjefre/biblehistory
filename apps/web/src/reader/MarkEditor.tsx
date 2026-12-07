import { useEffect, useRef, useState } from 'react';
import type { Mark } from '../local/study.ts';
import { useSession, useStoreQuery } from '../session.ts';

/** Tags typed as "grace, covenant" → ["grace", "covenant"]. */
export const parseTags = (s: string) =>
  s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

/**
 * Opens on a tapped highlight or bookmark: its colour, comment or note, title
 * and tags. Every change is saved on this device as it is made.
 */
export function MarkEditor({
  mark,
  top,
  onClose,
}: {
  mark: Mark;
  top: number;
  onClose: () => void;
}) {
  const { store } = useSession();
  const styles = useStoreQuery(() => store.study.styles(), []);
  const [comment, setComment] = useState(mark.comment ?? '');
  const [title, setTitle] = useState(mark.title ?? '');
  const [tags, setTags] = useState(mark.tags.join(', '));

  // Another device's change arrives: show it (compared as strings, so a
  // re-read of the same values does not reset what is being typed).
  const savedTags = mark.tags.join(', ');
  useEffect(() => setComment(mark.comment ?? ''), [mark.comment]);
  useEffect(() => setTitle(mark.title ?? ''), [mark.title]);
  useEffect(() => setTags(savedTags), [savedTags]);

  const target = mark.kind === 'highlight' ? { highlight_id: mark.id } : { bookmark_id: mark.id };
  const saveText = () => {
    const c = comment.trim() || null;
    if (mark.kind === 'highlight') {
      if (c !== mark.comment) void store.study.updateHighlight(mark.id, { comment: c });
    } else {
      const t = title.trim() || null;
      if (c !== mark.comment || t !== mark.title)
        void store.study.updateBookmark(mark.id, { note: c, title: t });
    }
  };
  // What was last saved from here, so blur, Enter and Done do not save the same tags twice.
  const lastTags = useRef(savedTags);
  useEffect(() => {
    lastTags.current = savedTags;
  }, [savedTags]);
  const saveTags = () => {
    const next = parseTags(tags).join(', ');
    if (next.toLowerCase() === lastTags.current.toLowerCase()) return;
    lastTags.current = next;
    void store.study.setTags(target, parseTags(next));
  };
  const remove = async () => {
    if (mark.kind === 'highlight') await store.study.deleteHighlight(mark.id);
    else await store.study.deleteBookmark(mark.id);
    onClose();
  };

  return (
    <div
      className="mark-editor"
      role="dialog"
      aria-label={mark.kind === 'highlight' ? 'Highlight' : 'Bookmark'}
      style={{ top }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="mark-editor-head">
        <strong>{mark.kind === 'highlight' ? 'Highlight' : 'Bookmark'}</strong>
        <span className="muted">{mark.label}</span>
        {mark.status === 'needs_review' && (
          <span className="badge" title="The source text changed after this was made">
            needs review
          </span>
        )}
        <span className="spacer" />
        <button type="button" className="quiet" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {mark.kind === 'highlight' && (
        <fieldset className="swatches" aria-label="Colour">
          {styles?.map((s) => (
            <button
              key={s.id}
              type="button"
              className="swatch"
              aria-pressed={s.id === mark.style_id}
              style={{ background: s.color }}
              title={s.name}
              aria-label={s.name}
              onClick={() => void store.study.updateHighlight(mark.id, { style_id: s.id })}
            />
          ))}
          <span className="muted swatch-name">{mark.style_name}</span>
        </fieldset>
      )}
      {mark.kind === 'bookmark' && (
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveText} />
        </label>
      )}
      <label>
        {mark.kind === 'highlight' ? 'Comment' : 'Note'}
        <textarea
          rows={3}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onBlur={saveText}
        />
      </label>
      <label>
        Tags
        <input
          value={tags}
          placeholder="grace, covenant"
          onChange={(e) => setTags(e.target.value)}
          onBlur={saveTags}
          onKeyDown={(e) => {
            if (e.key === 'Enter') saveTags();
          }}
        />
      </label>
      <div className="mark-editor-actions">
        <button type="button" className="danger" onClick={remove}>
          Delete
        </button>
        <button
          type="button"
          onClick={() => {
            saveText();
            saveTags();
            onClose();
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
}
