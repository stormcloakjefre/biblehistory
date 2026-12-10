import type { Passage } from '../api.ts';
import type { Mark } from '../local/study.ts';
import { type PaintedHighlight, PassageText } from './PassageText.tsx';

/** Text recognition was unsure of this passage (3.2). */
export const doubtful = (p: Passage) =>
  p.text_status === 'ocr_unreviewed' && (p.ocr_confidence ?? 1) < LOW_CONFIDENCE;
const LOW_CONFIDENCE = 0.9;

export function Passages({
  passages,
  pages,
  target,
  highlights,
  bookmarks,
}: {
  passages: Passage[];
  pages: Record<string, string | null>;
  target: string | null;
  highlights: Map<string, PaintedHighlight[]>;
  bookmarks: Map<string, Mark>;
}) {
  const pageLabel = (i: number) => pages[i] ?? '?';
  // Mark a printed page where a paragraph starts on a new one.
  const startsPage = new Set<string>();
  let prevEnd: number | null = null;
  for (const p of passages) {
    if (p.page_start !== null && p.page_start !== prevEnd) startsPage.add(p.id);
    prevEnd = p.page_end ?? prevEnd;
  }
  const blocks: { key: string; heading?: Passage; verses: Passage[]; poetry: boolean }[] = [];
  for (const p of passages) {
    if (p.kind === 'heading') {
      blocks.push({ key: p.id, heading: p, verses: [], poetry: false });
      continue;
    }
    const breaks = p.markup.filter((m) => m.type === 'break' && m.start === 0);
    const last = blocks.at(-1);
    if (p.kind !== 'verse' || !last || last.heading || breaks.length > 0) {
      const poetry = breaks.some((b) => /^q/.test(b.attrs?.style ?? ''));
      blocks.push({ key: p.id, verses: [p], poetry });
    } else {
      last.verses.push(p);
    }
  }
  return (
    <>
      {blocks.map((b) => {
        if (b.heading) {
          return (
            <h3
              key={b.key}
              data-passage-id={b.heading.id}
              className={`reader-heading h-${b.heading.markup.find((m) => m.type === 'heading')?.attrs?.style ?? 'h'}`}
            >
              <PassageText
                text={b.heading.text}
                markup={b.heading.markup}
                pageLabel={pageLabel}
                highlights={highlights.get(b.heading.id)}
              />
            </h3>
          );
        }
        return (
          <p key={b.key} className={b.poetry ? 'reader-p poetry' : 'reader-p'}>
            {b.verses.map((v) => (
              <span
                key={v.id}
                className={`${v.passage_key === target || v.id === target ? 'passage target' : 'passage'}${doubtful(v) ? ' ocr-doubt' : ''}`}
                title={
                  doubtful(v)
                    ? `Read by text recognition with low confidence (${Math.round((v.ocr_confidence ?? 0) * 100)}%): check it against the page`
                    : undefined
                }
                data-key={v.passage_key}
                data-canon={v.canon_ref ?? undefined}
                data-align={v.kjv_ref ?? v.canon_ref ?? undefined}
                data-passage-id={v.id}
              >
                {bookmarks.has(v.id) && (
                  <button
                    type="button"
                    className="bookmark-ribbon"
                    data-nontext
                    data-bookmark={bookmarks.get(v.id)?.id}
                    title={bookmarks.get(v.id)?.title ?? 'Bookmark'}
                    aria-label={`Bookmark: ${bookmarks.get(v.id)?.title ?? ''}`}
                  />
                )}
                {v.kind === 'verse' && (
                  <sup className="verse-num" data-nontext>
                    {v.passage_key.split('.').at(-1)}
                  </sup>
                )}
                {startsPage.has(v.id) && v.page_start !== null && (
                  <span className="page-mark" data-nontext>
                    {pageLabel(v.page_start)}
                  </span>
                )}
                <PassageText
                  text={v.text}
                  markup={v.markup}
                  pageBreaks={v.page_breaks}
                  pageLabel={pageLabel}
                  highlights={highlights.get(v.id)}
                />
                <span data-nontext> </span>
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
}
