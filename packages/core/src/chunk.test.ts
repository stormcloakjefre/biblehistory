import { describe, expect, it } from 'vitest';
import { chunkPassages } from './chunk.ts';

const p = (id: string, n: number, section = 's1', kind = 'paragraph') => ({
  id,
  text: 'x'.repeat(n),
  section_id: section,
  kind,
});

describe('chunkPassages (4.1)', () => {
  it('groups passages up to the target, never splitting one', () => {
    const c = chunkPassages([p('a', 400), p('b', 400), p('c', 400), p('d', 400)]);
    expect(c.map((x) => x.ids)).toEqual([['a', 'b', 'c'], ['d']]);
    expect(c[0]?.text).toBe(`${'x'.repeat(400)}\n${'x'.repeat(400)}\n${'x'.repeat(400)}`);
  });

  it('keeps sections apart and long passages alone', () => {
    const c = chunkPassages([p('a', 100), p('b', 100, 's2'), p('c', 3000, 's2'), p('d', 50, 's2')]);
    expect(c.map((x) => [x.start, x.end])).toEqual([
      ['a', 'a'],
      ['b', 'b'],
      ['c', 'c'],
      ['d', 'd'],
    ]);
  });

  it('starts a chunk at a heading and keeps it with what follows', () => {
    const c = chunkPassages([p('a', 300), p('h', 20, 's1', 'heading'), p('b', 990)]);
    expect(c.map((x) => x.ids)).toEqual([['a'], ['h', 'b']]);
  });
});
