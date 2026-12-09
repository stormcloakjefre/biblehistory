import { describe, expect, it } from 'vitest';
import { parseCrossReferences } from './crossrefs.ts';

describe('parseCrossReferences', () => {
  it('reads verses, runs of verses and votes, and skips what it cannot place', () => {
    const tsv = [
      'From Verse\tTo Verse\tVotes\t#www.openbible.info CC-BY 2026-01-01',
      'Gen.1.1\tProv.8.22-Prov.8.30\t59',
      'Gen.1.1\tJohn.1.1\t362',
      'John.3.16\tRom.5.8\t-2',
      'Nope.1.1\tGen.1.1\t4',
      'Gen.1.1\tGen.1.5-Gen.1.2\t1',
      '',
    ].join('\n');
    const { refs, skipped } = parseCrossReferences(tsv);
    expect(refs).toEqual([
      { from: 1_001_001, to: [20_008_022, 20_008_030], votes: 59 },
      { from: 1_001_001, to: [43_001_001, 43_001_001], votes: 362 },
      { from: 43_003_016, to: [45_005_008, 45_005_008], votes: -2 },
    ]);
    expect(skipped).toBe(2);
  });
});
