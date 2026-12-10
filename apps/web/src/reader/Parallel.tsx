/**
 * Parallel editions: the chapter being read, in a second Bible edition, in a
 * column beside the text. The column follows the reader: whichever verse is
 * at the top of the text (or the first on the page) is brought to the top
 * of the column, matched by its canonical reference.
 */
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Edition, Passage } from '../api.ts';
import { Passages } from './Passages.tsx';
import { firstShown } from './paging.ts';
import { GhostSelect } from './ReaderTools.tsx';
import type { LibrarySource } from './source.ts';

const KEY = 'reader.parallel';
const NO_MARKS = new Map();

/** The second edition chosen on this device ('' when the column is closed). */
export function useParallelEdition() {
  const [id, setId] = useState(() => localStorage.getItem(KEY) ?? '');
  const choose = (next: string) => {
    localStorage.setItem(KEY, next);
    setId(next);
  };
  return [id, choose] as const;
}

/** Bible editions other than the one being read, which can sit beside it. */
export const parallelChoices = (editions: Edition[], editionId: string | null | undefined) =>
  editions.filter((e) => e.work_kind === 'scripture' && e.id !== editionId);

export function Parallel({
  source,
  editions,
  editionId,
  fromEditionId,
  chapterRef,
  title,
  follow,
  onChoose,
  onClose,
}: {
  source: LibrarySource;
  /** The editions that can be chosen for the column. */
  editions: Edition[];
  editionId: string;
  /** The edition being read, whose numbering `chapterRef` is in. */
  fromEditionId: string;
  /** The chapter being read, e.g. 'John.3'. */
  chapterRef: string;
  /** The chapter's title as the reader shows it, e.g. 'John 3'. */
  title: string;
  /** The reader's text box, whose first verse in view the column follows. */
  follow: { box: HTMLElement | null; across: boolean };
  onChoose: (id: string) => void;
  onClose: () => void;
}) {
  const edition = editions.find((e) => e.id === editionId);
  const [state, setState] = useState<
    | { key: string; passages: Passage[]; pages: Record<string, string | null> }
    | { key: string; missing: string }
  >();
  const key = `${editionId}:${chapterRef}`;
  const column = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const at = await source.locate(editionId, chapterRef, fromEditionId);
      const { passages, pages } = await source.passages(editionId, at.section_id);
      if (alive) setState({ key, passages, pages });
    })().catch(() => {
      if (alive) setState({ key, missing: 'This chapter is not in this edition.' });
    });
    return () => {
      alive = false;
    };
  }, [source, editionId, fromEditionId, chapterRef, key]);

  const ready = state?.key === key && 'passages' in state;

  // Keep the column on the verse the reader is at.
  useEffect(() => {
    const { box, across } = follow;
    const col = column.current;
    if (!box || !col || !ready) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const lead = firstShown(box, across);
        // By English numbering, so Septuagint Psalm 22 follows Psalm 23.
        const ref = lead?.dataset.align;
        if (!lead || !ref) return;
        const match = col.querySelector<HTMLElement>(`[data-align="${CSS.escape(ref)}"]`);
        if (!match) return;
        // Put the verse at the same height as it stands in the reader.
        const offset = Math.max(
          0,
          lead.getBoundingClientRect().top - box.getBoundingClientRect().top,
        );
        const top =
          match.getBoundingClientRect().top - col.getBoundingClientRect().top + col.scrollTop;
        col.scrollTo({ top: Math.max(0, top - offset), behavior: 'smooth' });
      });
    };
    sync();
    box.addEventListener('scroll', sync, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      box.removeEventListener('scroll', sync);
    };
  }, [follow, ready]);

  return (
    <section className="reader-parallel" aria-label="Parallel edition">
      <div className="parallel-head">
        <GhostSelect
          label="Parallel edition"
          shown={edition?.abbreviation ?? edition?.title ?? ''}
          value={editionId}
          onChange={(e) => onChoose(e.target.value)}
        >
          {editions.map((e) => (
            <option key={e.id} value={e.id}>
              {e.abbreviation ? `${e.abbreviation} · ${e.title}` : e.title}
            </option>
          ))}
        </GhostSelect>
        <span className="spacer" />
        <button
          type="button"
          className="quiet icon-button"
          aria-label="Close parallel edition"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <div className="parallel-text" ref={column} lang={edition?.language}>
        {state?.key !== key ? (
          <p className="muted small">Loading…</p>
        ) : 'missing' in state ? (
          <p className="muted small">{state.missing}</p>
        ) : (
          <>
            <header className="reader-title">
              <p className="reader-eyebrow">{edition?.title}</p>
              <h1>{title}</h1>
            </header>
            <Passages
              passages={state.passages}
              pages={state.pages}
              target={null}
              highlights={NO_MARKS}
              bookmarks={NO_MARKS}
            />
          </>
        )}
      </div>
    </section>
  );
}
