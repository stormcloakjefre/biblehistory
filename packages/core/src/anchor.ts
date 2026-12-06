import { codePointLength, sliceCodePoints } from './text.ts';

/** A point in a source: a passage and a code-point offset into its text. */
export interface PassagePoint {
  passageId: string;
  offset: number;
}

export interface PassageText {
  id: string;
  text: string;
}

/** Separator between passages when an anchor spans several of them. */
export const PASSAGE_SEPARATOR = '\n';

/**
 * The text an anchor covers, given the passages in reading order. This is the
 * same rule as study.resolve_text() in the database, which refuses an anchor
 * whose `exact` differs from this result. The client builds `exact` here, from
 * the passage model, never from the DOM's own text.
 */
export function resolveAnchorText(
  passages: readonly PassageText[],
  start: PassagePoint,
  end: PassagePoint,
): string {
  const si = passages.findIndex((p) => p.id === start.passageId);
  const ei = passages.findIndex((p) => p.id === end.passageId);
  if (si < 0 || ei < 0) throw new Error('anchor passage not found among the given passages');
  if (si > ei || (si === ei && start.offset > end.offset)) {
    throw new Error('anchor start is after its end');
  }
  const startPassage = passages[si] as PassageText;
  const endPassage = passages[ei] as PassageText;
  if (
    start.offset > codePointLength(startPassage.text) ||
    end.offset > codePointLength(endPassage.text)
  ) {
    throw new RangeError('anchor offset beyond passage length');
  }
  if (si === ei) return sliceCodePoints(startPassage.text, start.offset, end.offset);
  return [
    sliceCodePoints(startPassage.text, start.offset),
    ...passages.slice(si + 1, ei).map((p) => p.text),
    sliceCodePoints(endPassage.text, 0, end.offset),
  ].join(PASSAGE_SEPARATOR);
}
