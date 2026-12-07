import { describe, expect, it } from 'vitest';
import { alignPassages, similarity } from './align.ts';

describe('alignPassages (3.4)', () => {
  it('matches unchanged, lightly changed, added and removed passages in order', () => {
    const before = [
      'On Grace',
      'Grace is the tree and unmerited tavour of God toward sinners.',
      'A passage that the new reading drops entirely, about something else.',
      'Amen.',
    ];
    const after = [
      'On Grace',
      'A preface the first reading missed altogether, on another subject.',
      'Grace is the free and unmerited favour of God toward sinners.',
      'Amen.',
    ];
    expect(alignPassages(before, after)).toEqual([0, null, 1, 3]);
  });

  it('does not match repeated short texts out of order', () => {
    expect(
      alignPassages(['Amen.', 'Text one here.', 'Amen.'], ['Amen.', 'Text one here.', 'Amen.']),
    ).toEqual([0, 1, 2]);
    expect(alignPassages(['B b b b', 'A a a a'], ['A a a a', 'B b b b'])).toHaveLength(2);
  });

  it('weighs likeness', () => {
    expect(similarity('Grace and peace', 'grace  and peace')).toBe(1);
    expect(similarity('Grace and peace', 'Grace and pcace')).toBeGreaterThan(0.6);
    expect(similarity('Grace and peace', 'Something else')).toBeLessThan(0.3);
  });
});
