/**
 * Where text sits on a page (milestone 3.1). A passage read from a PDF keeps
 * a box for each of its lines: the code-point range of the passage text the
 * line holds, and the line's box in PDF points from the page's top left.
 *
 * Highlights on the original page are drawn from these boxes. Within a line,
 * a character's place is interpolated between the points where the PDF's
 * runs of text start (`stops`, when the line has several), else across the
 * whole line, so a highlight that starts mid-line starts where the word is
 * even in justified text.
 */
export interface LineBox {
  page_index: number;
  start: number;
  end: number;
  bbox: [number, number, number, number];
  /** Where runs of text start: [code-point offset from the line's start, x]. */
  stops?: [number, number][];
}

/**
 * Optional: the passage text and a way to measure it, so letters of
 * different widths are weighed properly within a run (the browser measures
 * with a real font; without it every letter counts the same).
 */
export interface Measure {
  text: string;
  width: (s: string) => number;
}

/** The x of a code-point offset within a line. */
function xAt(l: LineBox, offset: number, m?: Measure): number {
  const [x, , w] = l.bbox;
  const len = Math.max(1, l.end - l.start);
  const chars = m ? [...m.text].slice(l.start, l.end) : null;
  // Where offset c falls between two points, by measured width when we can.
  const between = (c0: number, x0: number, c1: number, x1: number, c: number) => {
    if (c1 === c0) return x0;
    if (chars) {
      const all = m?.width(chars.slice(c0, c1).join('')) ?? 0;
      if (all > 0) return x0 + ((x1 - x0) * (m?.width(chars.slice(c0, c).join('')) ?? 0)) / all;
    }
    return x0 + ((x1 - x0) * (c - c0)) / (c1 - c0);
  };
  const points: [number, number][] = [
    ...(l.stops?.length && (l.stops[0] as [number, number])[0] === 0
      ? []
      : [[0, x] as [number, number]]),
    ...(l.stops ?? []),
    [len, x + w],
  ];
  const c = Math.min(len, Math.max(0, offset));
  for (let i = 0; i < points.length - 1; i++) {
    const [c0, x0] = points[i] as [number, number];
    const [c1, x1] = points[i + 1] as [number, number];
    if (c <= c1 || i === points.length - 2) return between(c0, x0, c1, x1, c);
  }
  return x + w;
}

export interface PageRect {
  page_index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The boxes covering code points [start, end) of a passage. */
export function rangeRects(
  lines: LineBox[] | null | undefined,
  start: number,
  end: number,
  measure?: Measure,
): PageRect[] {
  const out: PageRect[] = [];
  if (!lines || end <= start) return out;
  for (const l of lines) {
    const from = Math.max(start, l.start);
    const to = Math.min(end, l.end);
    if (to <= from) continue;
    const [, y, , h] = l.bbox;
    const a = xAt(l, from - l.start, measure);
    const b = xAt(l, to - l.start, measure);
    out.push({ page_index: l.page_index, x: a, y, w: Math.max(0.5, b - a), h });
  }
  return out;
}

/** The pages a passage's lines are on, in order. */
export const linePages = (lines: LineBox[] | null | undefined) => [
  ...new Set((lines ?? []).map((l) => l.page_index)),
];

/** The passage offset nearest a point on a page, or null if no line is there. */
export function offsetAt(
  lines: LineBox[] | null | undefined,
  page: number,
  px: number,
  py: number,
  measure?: Measure,
): number | null {
  for (const l of lines ?? []) {
    const [x, y, w, h] = l.bbox;
    if (l.page_index !== page || py < y || py > y + h || px < x - 4 || px > x + w + 4) continue;
    // The offset whose x is nearest the point.
    let best = l.start;
    let gap = Number.POSITIVE_INFINITY;
    for (let c = 0; c <= l.end - l.start; c++) {
      const d = Math.abs(xAt(l, c, measure) - px);
      if (d < gap) {
        gap = d;
        best = l.start + c;
      }
    }
    return best;
  }
  return null;
}
