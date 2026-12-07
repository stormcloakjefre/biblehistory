import { type CSSProperties, type ReactNode, useState } from 'react';
import type { Markup } from '../api.ts';

/** CSS classes for the span types the importers produce. */
const SPAN_CLASS: Record<string, string> = {
  italic: 'm-italic',
  bold: 'm-bold',
  bdit: 'm-bold m-italic',
  added: 'm-added',
  words_of_jesus: 'm-woj',
  divine_name: 'm-divine',
  small_caps: 'm-divine',
  selah: 'm-italic',
  superscript: 'm-sup',
  scripture: 'm-scripture',
  foreign: 'm-foreign',
};

/** The part of a highlight inside one passage (code points). */
export interface PaintedHighlight {
  id: string;
  start: number;
  end: number;
  color: string;
}

/**
 * Plain text plus spans → React nodes. Offsets are code points (not UTF-16
 * units), so the text is split with Array.from. Point markers (notes, page
 * breaks) are drawn at their offsets.
 */
export function PassageText({
  text,
  markup,
  pageBreaks = [],
  pageLabel,
  highlights = [],
}: {
  text: string;
  markup: Markup[];
  pageBreaks?: { offset: number; page_index: number }[];
  pageLabel: (index: number) => string;
  /** Painted under the text; where highlights overlap, the later one shows. */
  highlights?: PaintedHighlight[];
}) {
  const chars = Array.from(text);
  const spans = markup.filter((m) => m.end > m.start && SPAN_CLASS[m.type]);
  const points = [
    ...markup
      .filter((m) => m.type === 'note' && m.attrs?.text)
      .map((m) => ({ at: m.start, node: 'note' as const, m })),
    ...pageBreaks.map((b) => ({ at: b.offset, node: 'page' as const, page: b.page_index })),
  ].sort((a, b) => a.at - b.at);

  const cuts = new Set<number>([0, chars.length]);
  for (const s of spans) cuts.add(s.start).add(s.end);
  const marks = highlights.filter((h) => h.end > h.start);
  for (const h of marks) cuts.add(h.start).add(h.end);
  for (const p of points) cuts.add(p.at);
  const bounds = [...cuts].filter((c) => c >= 0 && c <= chars.length).sort((a, b) => a - b);

  const out: ReactNode[] = [];
  let n = 0;
  for (let i = 0; i < bounds.length; i++) {
    const at = bounds[i] as number;
    for (const p of points.filter((x) => x.at === at)) {
      if (p.node === 'note') {
        out.push(<NoteMark key={n++} kind={p.m.attrs?.kind} text={p.m.attrs?.text ?? ''} />);
      } else {
        out.push(
          <span
            key={n++}
            className="page-mark"
            data-nontext
            title={`Printed page ${pageLabel(p.page)}`}
          >
            {pageLabel(p.page)}
          </span>,
        );
      }
    }
    const next = bounds[i + 1];
    if (next === undefined) break;
    const piece = chars.slice(at, next).join('');
    const cls = spans
      .filter((s) => s.start <= at && s.end >= next)
      .map((s) => SPAN_CLASS[s.type])
      .join(' ');
    const scripture = spans.find((s) => s.type === 'scripture' && s.start <= at && s.end >= next);
    const styled = cls ? (
      <span key={n++} className={cls} title={scripture?.attrs?.osis}>
        {piece}
      </span>
    ) : (
      piece
    );
    const mark = marks.findLast((h) => h.start <= at && h.end >= next);
    out.push(
      mark ? (
        <mark
          key={n++}
          className="hl"
          data-highlight={mark.id}
          style={{ '--hl': mark.color } as CSSProperties}
        >
          {styled}
        </mark>
      ) : (
        styled
      ),
    );
  }
  return <>{out}</>;
}

/** A tappable note marker (no hover on an iPad): tap to show the note in place. */
function NoteMark({ kind, text }: { kind?: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="note-mark"
        data-nontext
        aria-expanded={open}
        aria-label={kind === 'xref' ? 'Cross-reference' : 'Note'}
        onClick={() => setOpen(!open)}
      >
        {kind === 'xref' ? '†' : '*'}
      </button>
      {open && (
        <span className="note-body" data-nontext>
          {text}
        </span>
      )}
    </>
  );
}
