import { describe, expect, it } from 'vitest';
import { type LineBox, linePages, offsetAt, rangeRects } from './geometry.ts';

const lines: LineBox[] = [
  { page_index: 3, start: 0, end: 10, bbox: [100, 50, 200, 12] },
  { page_index: 3, start: 11, end: 21, bbox: [100, 64, 100, 12] },
  { page_index: 4, start: 22, end: 32, bbox: [80, 40, 200, 12] },
];

describe('rangeRects', () => {
  it('covers part of one line in proportion', () => {
    expect(rangeRects(lines, 2, 7)).toEqual([{ page_index: 3, x: 140, y: 50, w: 100, h: 12 }]);
  });
  it('spans lines and pages', () => {
    const r = rangeRects(lines, 5, 25);
    expect(r.map((x) => x.page_index)).toEqual([3, 3, 4]);
    expect(r[0]).toMatchObject({ x: 200, w: 100 });
    expect(r[1]).toMatchObject({ x: 100, w: 100 });
    expect(r[2]).toMatchObject({ x: 80, w: 60 });
  });
  it('is empty without geometry or for an empty range', () => {
    expect(rangeRects(null, 0, 5)).toEqual([]);
    expect(rangeRects(lines, 4, 4)).toEqual([]);
    // The space between two lines belongs to neither.
    expect(rangeRects(lines, 10, 11)).toEqual([]);
  });
});

describe('runs of text in a justified line', () => {
  // "aa bb cc": runs start at 0 (x 100), 3 (x 150), 6 (x 190); the line ends at 210.
  const line: LineBox = {
    page_index: 0,
    start: 10,
    end: 18,
    bbox: [100, 0, 110, 10],
    stops: [
      [0, 100],
      [3, 150],
      [6, 190],
    ],
  };
  it('places words where the runs start', () => {
    const [bb] = rangeRects([line], 13, 15);
    expect(bb?.x).toBe(150);
    // Two of the run's three code points ("bb" of "bb "), spread over its 40 points.
    expect(bb?.w).toBeCloseTo(26.67, 1);
    expect(rangeRects([line], 16, 18)[0]).toMatchObject({ x: 190, w: 20 });
  });
  it('maps a point back to the word under it', () => {
    expect(offsetAt([line], 0, 151, 5)).toBe(13);
  });
});

describe('measured letters', () => {
  it('weighs wide and narrow letters', () => {
    // "WWii": with every letter equal, "ii" would start halfway; measured, much later.
    const line: LineBox = { page_index: 0, start: 0, end: 4, bbox: [0, 0, 100, 10] };
    const width = (s: string) => [...s].reduce((n, ch) => n + (ch === 'W' ? 9 : 1), 0);
    expect(rangeRects([line], 2, 4)[0]?.x).toBe(50);
    expect(rangeRects([line], 2, 4, { text: 'WWii', width })[0]?.x).toBe(90);
  });
});

describe('pages and points', () => {
  it('lists pages', () => expect(linePages(lines)).toEqual([3, 4]));
  it('finds the offset under a point', () => {
    expect(offsetAt(lines, 3, 150, 70)).toBe(16);
    expect(offsetAt(lines, 3, 150, 200)).toBeNull();
    expect(offsetAt(lines, 4, 80, 45)).toBe(22);
  });
});
