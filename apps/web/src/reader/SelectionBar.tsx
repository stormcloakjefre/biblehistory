import { bookByOsis, makeAnchor, type PassagePoint } from '@rlw/core';
import { rangeToPassageRange } from '@rlw/core/dom';
import { useEffect, useState } from 'react';
import type { Edition, Passage } from '../api.ts';

interface Selected {
  text: string;
  reference: string;
  top: number;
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
  sectionName,
}: {
  root: HTMLElement | null;
  passages: Passage[];
  pages: Record<string, string | null>;
  edition: Edition;
  sectionName: string;
}) {
  const [selected, setSelected] = useState<Selected | null>(null);
  const [copied, setCopied] = useState(false);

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
      setSelected({
        text: anchor.exact.replace(/\n/g, ' '),
        reference,
        top: rect.top - box.top + root.scrollTop,
        left: Math.max(0, Math.min(rect.left - box.left, box.width - 260)),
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
      style={{ top: Math.max(0, selected.top - 44), left: selected.left }}
    >
      <span className="selection-ref">{selected.reference}</span>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={copy}>
        {copied ? 'Copied' : 'Copy with reference'}
      </button>
    </div>
  );
}
