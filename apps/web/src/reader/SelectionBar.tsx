import type { CitationKind } from '@rlw/core';
import { type AnchorDraft, bookByOsis, makeAnchor, type PassagePoint } from '@rlw/core';
import { rangeToPassageRange } from '@rlw/core/dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Edition, Passage } from '../api.ts';
import type { AnchorInput } from '../local/study.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { insertCitation, useActiveEditor } from '../writing/activeEditor.ts';
import { runResearch } from './Ask.tsx';

interface Selected {
  text: string;
  reference: string;
  anchor: AnchorDraft;
  /** The selection's top and bottom, in the text's scrolled coordinates. */
  top: number;
  bottom: number;
  left: number;
}

/** "John.3.16" → { book: "John", chapter: 3, verse: "16" } */
const splitRef = (ref: string | null) => {
  const m = ref ? /^(.+)\.(\d+)\.(\d+[a-z]?)$/.exec(ref) : null;
  return m ? { osis: m[1] as string, chapter: m[2] as string, verse: m[3] as string } : null;
};

function bibleReference(first: Passage, last: Passage, edition: Edition): string | null {
  const a = splitRef(first.canon_ref);
  const b = splitRef(last.canon_ref);
  if (!a || !b) return null;
  const book = bookByOsis(a.osis)?.name ?? a.osis;
  // The last passage may be a bridge ("John.3.17-18"): take its key's end.
  const lastVerse = last.passage_key.split('.').at(-1)?.split('-').at(-1) ?? b.verse;
  let ref = `${book} ${a.chapter}:${a.verse}`;
  if (a.chapter !== b.chapter) ref += `–${b.chapter}:${lastVerse}`;
  else if (lastVerse !== a.verse) ref += `–${lastVerse}`;
  return `${ref}, ${edition.abbreviation ?? edition.title}`;
}

/** The printed page at a point: the passage's first page, moved on by any page break before it. */
function pageAt(p: Passage, offset: number): number | null {
  let page = p.page_start;
  for (const b of p.page_breaks) if (b.offset <= offset) page = b.page_index;
  return page;
}

function workReference(
  start: PassagePoint,
  end: PassagePoint,
  passages: Passage[],
  pages: Record<string, string | null>,
  edition: Edition,
  sectionName: string,
): string {
  const byId = new Map(passages.map((p) => [p.id, p]));
  const from = pageAt(byId.get(start.passageId) as Passage, start.offset);
  const to = pageAt(byId.get(end.passageId) as Passage, Math.max(0, end.offset - 1));
  const label = (i: number | null) => (i === null ? null : pages[i]);
  const f = label(from);
  const t = label(to);
  const page = f ? (t && t !== f ? `pp. ${f}–${t}` : `p. ${f}`) : null;
  return [edition.abbreviation ?? edition.title, sectionName, page].filter(Boolean).join(', ');
}

/**
 * Selecting text in the reader offers "Copy with reference": the exact
 * passage text (built from the passage model, not the screen, so verse
 * numbers and note markers never leak in) and a reference to it.
 */
export function SelectionBar({
  root,
  passages,
  pages,
  edition,
  sectionId,
  sectionName,
}: {
  root: HTMLElement | null;
  passages: Passage[];
  pages: Record<string, string | null>;
  edition: Edition;
  sectionId: string | null;
  sectionName: string;
}) {
  const { store } = useSession();
  const styles = useStoreQuery(() => store.study.styles(), []);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [copied, setCopied] = useState(false);
  const [inserting, setInserting] = useState(false);
  const editor = useActiveEditor();
  const barRef = useRef<HTMLDivElement>(null);
  /** Where the bar sits: just above the selection, or below it when there is no room above. */
  const [barTop, setBarTop] = useState<number | null>(null);

  useEffect(() => {
    if (!root) return;
    let timer: number | undefined;
    const update = () => {
      const sel = document.getSelection();
      const range = sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      if (!range || !root.contains(range.commonAncestorContainer)) {
        setSelected(null);
        return;
      }
      const span = rangeToPassageRange(range, root);
      if (!span) {
        setSelected(null);
        return;
      }
      const ordered = passages.map((p) => ({ id: p.id, text: p.text }));
      const anchor = makeAnchor(ordered, span.start, span.end);
      const first = passages.find((p) => p.id === span.start.passageId) as Passage;
      const last = passages.find((p) => p.id === span.end.passageId) as Passage;
      const reference =
        bibleReference(first, last, edition) ??
        workReference(span.start, span.end, passages, pages, edition, sectionName);
      const rect = range.getBoundingClientRect();
      const box = root.getBoundingClientRect();
      setCopied(false);
      setInserting(false);
      setSelected({
        text: anchor.exact.replace(/\n/g, ' '),
        reference,
        anchor,
        top: rect.top - box.top + root.scrollTop,
        bottom: rect.bottom - box.top + root.scrollTop,
        left: Math.max(0, Math.min(rect.left - box.left, box.width - 520)),
      });
    };
    const onChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 150);
    };
    document.addEventListener('selectionchange', onChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onChange);
    };
  }, [root, passages, pages, edition, sectionName]);

  /** The selection as a stored anchor: where it is, and the text versions it was made against. */
  const anchorInput = (sel: Selected): AnchorInput => {
    const version = (id: string) => passages.find((p) => p.id === id)?.text_version ?? 1;
    return {
      ...sel.anchor,
      editionId: edition.id,
      sectionId,
      label: sel.reference,
      startVersion: version(sel.anchor.start.passageId),
      endVersion: version(sel.anchor.end.passageId),
    };
  };
  const done = () => {
    document.getSelection()?.removeAllRanges();
    setSelected(null);
  };
  const highlight = async (styleId: string) => {
    if (!selected) return;
    await store.study.createHighlight(anchorInput(selected), styleId);
    done();
  };
  const bookmark = async () => {
    if (!selected) return;
    // A bookmark marks where the selection starts.
    const at = selected.anchor.start;
    const passage = passages.find((p) => p.id === at.passageId);
    const point = { passageId: at.passageId, offset: 0 };
    const draft = makeAnchor(
      passages.map((p) => ({ id: p.id, text: p.text })),
      point,
      point,
    );
    await store.study.createBookmark(
      {
        ...draft,
        editionId: edition.id,
        sectionId,
        label: selected.reference,
        startVersion: passage?.text_version ?? 1,
        endVersion: passage?.text_version ?? 1,
      },
      selected.text.slice(0, 120),
    );
    done();
  };

  /** Cite the selection in the open document: the citation keeps this exact place. */
  const cite = async (kind: CitationKind) => {
    if (!selected || !editor) return;
    const input = anchorInput(selected);
    const id = await store.study.citeLibrary(input, kind);
    insertCitation(editor, id, kind, input.exact);
    done();
  };

  // Never cover the words being acted on: measure the bar, then place it.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!selected || !bar || !root) {
      setBarTop(null);
      return;
    }
    const gap = 8;
    const above = selected.top - bar.offsetHeight - gap;
    setBarTop(above >= root.scrollTop ? above : selected.bottom + gap);
  }, [selected, root]);

  if (!selected) return null;
  const copy = async () => {
    const text = `“${selected.text}” (${selected.reference})`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div
      className="selection-bar"
      role="toolbar"
      aria-label="Selection"
      ref={barRef}
      style={{
        top: barTop ?? selected.top,
        left: selected.left,
        visibility: barTop === null ? 'hidden' : undefined,
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && inserting) {
          e.stopPropagation();
          setInserting(false);
        }
      }}
    >
      <span className="selection-ref">{selected.reference}</span>
      <span className="swatches">
        {styles?.map((st) => (
          <button
            key={st.id}
            type="button"
            className="swatch"
            style={{ background: st.color }}
            title={`Highlight: ${st.name}`}
            aria-label={`Highlight ${st.name}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void highlight(st.id)}
          />
        ))}
      </span>
      <span className="selection-actions">
        <button
          type="button"
          className="quiet"
          onMouseDown={(e) => e.preventDefault()}
          onClick={bookmark}
        >
          Bookmark
        </button>
        <button
          type="button"
          className="quiet"
          title="Copy the words with their reference"
          onMouseDown={(e) => e.preventDefault()}
          onClick={copy}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button
          type="button"
          className="quiet"
          title="What the authors in your library say about this passage (AI)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            runResearch(
              { kind: 'compare', passage_id: selected.anchor.start.passageId },
              `Compare the authors on ${selected.reference}`,
            )
          }
        >
          Compare authors
        </button>
      </span>
      {editor && (
        <span className="cite-actions">
          <button
            type="button"
            className="quiet insert-button"
            aria-haspopup="menu"
            aria-expanded={inserting}
            title="Put this passage into the open document"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setInserting(!inserting)}
          >
            Insert <span aria-hidden="true">▾</span>
          </button>
          {inserting && (
            <span className="insert-menu" role="menu" aria-label="Insert into your document">
              {(
                [
                  ['quotation', 'Quote', 'The words, with a footnote'],
                  ['reference', 'Cite', 'A footnote to this passage'],
                  ['paraphrase', 'Paraphrase', 'A footnote for your own wording'],
                ] as const
              ).map(([kind, label, hint]) => (
                <button
                  key={kind}
                  type="button"
                  className="insert-item"
                  role="menuitem"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void cite(kind)}
                >
                  <span className="insert-label">{label}</span>
                  <span className="insert-hint">{hint}</span>
                </button>
              ))}
            </span>
          )}
        </span>
      )}
    </div>
  );
}
