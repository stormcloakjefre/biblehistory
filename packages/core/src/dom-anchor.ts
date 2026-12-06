/**
 * DOM ⇄ passage mapping for the reader (architecture §6.3).
 *
 * The reader renders each passage in an element with `data-passage-id`. Its
 * text nodes, in order, spell the passage text exactly; anything else inside
 * it (verse numbers, note markers, page marks, spacing) sits in an element
 * marked `data-nontext` and is skipped. Offsets cross this boundary as
 * code points: a DOM Range counts UTF-16 units, so an astral character or a
 * decomposed accent would otherwise shift every highlight after it.
 */
import type { PassagePoint } from './anchor.ts';
import { codePointToUtf16, utf16ToCodePoint } from './text.ts';

const PASSAGE = '[data-passage-id]';
const NONTEXT = '[data-nontext]';

function elementOf(node: Node): Element | null {
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

/** The passage's own text nodes in document order (skipping non-text parts). */
export function passageTextNodes(passageEl: Element): Text[] {
  const doc = passageEl.ownerDocument;
  const walker = doc.createTreeWalker(passageEl, 4 /* NodeFilter.SHOW_TEXT */);
  const out: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const nontext = (n.parentElement as Element).closest(NONTEXT);
    if (!nontext || !passageEl.contains(nontext)) out.push(n as Text);
  }
  return out;
}

export function passageDomText(passageEl: Element): string {
  return passageTextNodes(passageEl)
    .map((t) => t.data)
    .join('');
}

/** UTF-16 length of the passage text that comes before (node, offset). */
function utf16Before(passageEl: Element, node: Node, offset: number): number {
  const point = passageEl.ownerDocument.createRange();
  point.setStart(node, offset);
  let total = 0;
  for (const t of passageTextNodes(passageEl)) {
    if (t === node) return total + offset;
    // Count a text node whole once its end is at or before the point.
    if (point.comparePoint(t, t.data.length) > 0) break;
    total += t.data.length;
  }
  return total;
}

/**
 * A DOM point → a passage point, or null if the point is outside every
 * passage. `bias` decides where a point between passages (or on a verse
 * number) snaps: 'forward' to the start of the next passage text (a
 * selection's start), 'backward' to the end of the previous one (its end).
 */
export function domToPassagePoint(
  node: Node,
  offset: number,
  root: Element,
  bias: 'forward' | 'backward',
): PassagePoint | null {
  const el = elementOf(node);
  const passage = el?.closest(PASSAGE);
  if (passage && root.contains(passage)) {
    const text = passageDomText(passage);
    const units = utf16Before(passage, node, offset);
    return {
      passageId: passage.getAttribute('data-passage-id') as string,
      offset: utf16ToCodePoint(text, Math.min(units, text.length)),
    };
  }
  // Between passages: snap to the nearest one in the chosen direction.
  const point = root.ownerDocument.createRange();
  point.setStart(node, offset);
  const all = Array.from(root.querySelectorAll(PASSAGE));
  const probe = root.ownerDocument.createRange();
  if (bias === 'forward') {
    for (const p of all) {
      probe.selectNodeContents(p);
      if (probe.compareBoundaryPoints(0 /* START_TO_START */, point) >= 0) {
        return { passageId: p.getAttribute('data-passage-id') as string, offset: 0 };
      }
    }
  } else {
    for (const p of all.reverse()) {
      probe.selectNodeContents(p);
      if (probe.compareBoundaryPoints(2 /* END_TO_END */, point) <= 0) {
        const text = passageDomText(p);
        return {
          passageId: p.getAttribute('data-passage-id') as string,
          offset: utf16ToCodePoint(text, text.length),
        };
      }
    }
  }
  return null;
}

/** A DOM Range (a selection) → start and end passage points, or null if it covers no passage text. */
export function rangeToPassageRange(
  range: Range,
  root: Element,
): { start: PassagePoint; end: PassagePoint } | null {
  const start = domToPassagePoint(range.startContainer, range.startOffset, root, 'forward');
  const end = domToPassagePoint(range.endContainer, range.endOffset, root, 'backward');
  if (!start || !end) return null;
  const order = Array.from(root.querySelectorAll(PASSAGE)).map((p) =>
    p.getAttribute('data-passage-id'),
  );
  const si = order.indexOf(start.passageId);
  const ei = order.indexOf(end.passageId);
  if (si > ei || (si === ei && start.offset >= end.offset)) return null;
  return { start, end };
}

/** A passage point → the DOM (text node, UTF-16 offset) where it falls. */
export function passagePointToDom(
  point: PassagePoint,
  root: Element,
): { node: Node; offset: number } | null {
  const passage = root.querySelector(`[data-passage-id="${CSS_escape(point.passageId)}"]`);
  if (!passage) return null;
  const texts = passageTextNodes(passage);
  const units = codePointToUtf16(passageDomText(passage), point.offset);
  let total = 0;
  for (const t of texts) {
    if (units <= total + t.data.length) return { node: t, offset: units - total };
    total += t.data.length;
  }
  return { node: passage, offset: passage.childNodes.length };
}

/** A pair of passage points → a DOM Range (for painting a highlight). */
export function passageRangeToDom(
  start: PassagePoint,
  end: PassagePoint,
  root: Element,
): Range | null {
  const s = passagePointToDom(start, root);
  const e = passagePointToDom(end, root);
  if (!s || !e) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(s.node, s.offset);
  range.setEnd(e.node, e.offset);
  return range;
}

function CSS_escape(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}
