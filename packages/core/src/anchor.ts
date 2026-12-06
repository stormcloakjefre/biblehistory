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

/** Code points of context kept on each side of an anchor (study.anchor.prefix/suffix). */
export const CONTEXT_LENGTH = 32;

export interface AnchorDraft {
  start: PassagePoint;
  end: PassagePoint;
  exact: string;
  prefix: string;
  suffix: string;
}

/** The passages joined in reading order, and where each starts in the joined text. */
function joined(passages: readonly PassageText[]) {
  const starts: number[] = [];
  let at = 0;
  for (const p of passages) {
    starts.push(at);
    at += codePointLength(p.text) + 1; // + separator
  }
  const chars = Array.from(passages.map((p) => p.text).join(PASSAGE_SEPARATOR));
  return { chars, starts };
}

/**
 * An anchor ready to send to the server: the covered text plus up to 32 code
 * points of context on each side (across passage boundaries), used to find
 * the text again if the passage is ever corrected (re-anchoring, §4.4).
 */
export function makeAnchor(
  passages: readonly PassageText[],
  start: PassagePoint,
  end: PassagePoint,
): AnchorDraft {
  const exact = resolveAnchorText(passages, start, end);
  const { chars, starts } = joined(passages);
  const at = (pt: PassagePoint) =>
    (starts[passages.findIndex((p) => p.id === pt.passageId)] as number) + pt.offset;
  const s = at(start);
  const e = at(end);
  return {
    start,
    end,
    exact,
    prefix: chars.slice(Math.max(0, s - CONTEXT_LENGTH), s).join(''),
    suffix: chars.slice(e, e + CONTEXT_LENGTH).join(''),
  };
}

/** Code points shared at the end of `a` and the end of `b` (or the starts, with `fromStart`). */
function overlap(a: string[], b: string[], fromStart: boolean): number {
  let n = 0;
  const max = Math.min(a.length, b.length);
  while (n < max) {
    const x = fromStart ? a[n] : a[a.length - 1 - n];
    const y = fromStart ? b[n] : b[b.length - 1 - n];
    if (x !== y) break;
    n++;
  }
  return n;
}

/**
 * Find an anchor's text again after the passages changed (re-ingestion or a
 * correction). Every occurrence of `exact` is scored by how much of the
 * stored prefix and suffix still surrounds it; the best one wins. Returns
 * null when the text is gone, or when two occurrences tie, so a person
 * decides (status needs_review) rather than the program guessing.
 */
export function relocateAnchor(
  passages: readonly PassageText[],
  anchor: Pick<AnchorDraft, 'exact' | 'prefix' | 'suffix'>,
): { start: PassagePoint; end: PassagePoint } | null {
  const exact = Array.from(anchor.exact);
  if (exact.length === 0) return null;
  const { chars, starts } = joined(passages);
  const prefix = Array.from(anchor.prefix);
  const suffix = Array.from(anchor.suffix);
  let best: { at: number; score: number } | null = null;
  let tie = false;
  for (let i = 0; i + exact.length <= chars.length; i++) {
    if (chars[i] !== exact[0]) continue;
    let match = true;
    for (let j = 1; j < exact.length; j++) {
      if (chars[i + j] !== exact[j]) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    const score =
      overlap(chars.slice(Math.max(0, i - prefix.length), i), prefix, false) +
      overlap(chars.slice(i + exact.length, i + exact.length + suffix.length), suffix, true);
    if (!best || score > best.score) {
      best = { at: i, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  if (!best || tie) return null;
  const point = (pos: number): PassagePoint => {
    let k = starts.length - 1;
    while (k > 0 && (starts[k] as number) > pos) k--;
    return { passageId: (passages[k] as PassageText).id, offset: pos - (starts[k] as number) };
  };
  return { start: point(best.at), end: point(best.at + exact.length) };
}

export interface AnchorRange {
  id: string;
  start: PassagePoint;
  end: PassagePoint;
}

/**
 * The part of each anchor that falls in each passage, for painting:
 * passage id → [{anchorId, start, end}] in code points. Overlapping anchors
 * produce overlapping segments; the painter layers them.
 */
export function anchorSegments(
  passages: readonly PassageText[],
  anchors: readonly AnchorRange[],
): Map<string, { anchorId: string; start: number; end: number }[]> {
  const index = new Map(passages.map((p, i) => [p.id, i]));
  const out = new Map<string, { anchorId: string; start: number; end: number }[]>();
  for (const a of anchors) {
    const si = index.get(a.start.passageId);
    const ei = index.get(a.end.passageId);
    // Anchors reaching outside the loaded passages are clipped to them.
    const from = si ?? (ei !== undefined ? 0 : undefined);
    const to = ei ?? (si !== undefined ? passages.length - 1 : undefined);
    if (from === undefined || to === undefined) continue;
    for (let i = from; i <= to; i++) {
      const p = passages[i] as PassageText;
      const start = i === si ? a.start.offset : 0;
      const end = i === ei ? a.end.offset : codePointLength(p.text);
      if (end <= start && !(si === ei && start === end)) continue;
      const list = out.get(p.id) ?? [];
      list.push({ anchorId: a.id, start, end });
      out.set(p.id, list);
    }
  }
  return out;
}
