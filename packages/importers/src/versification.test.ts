import { bibleOrd } from '@rlw/core';
import { describe, expect, it } from 'vitest';
import { compileRules, kjvOrd, parseVrs } from './versification.ts';

// Excerpts of SIL's eng.vrs, lxx.vrs and org.vrs.
const ENG = `# Versification  "English"
PSA 3:0-8 = PSA 3:1-9
JOL 2:28-32 = JOL 3:1-5
JOL 3:1-21 = JOL 4:1-21
MAL 4:1-6 = MAL 3:19-24
#! &ACT 19:40-41 = ACT 19:40
`;
const LXX = `# Versification  "Septuagint"
PSA 3:1-9 = PSA 3:1-9
PSA 9:22 = PSA 10:0
PSA 9:22-39 = PSA 10:1-18
PSA 22:1-6 = PSA 23:1-6
XYZ 1:1 = PSA 1:1
`;
const ORG = '# Versification  "Original"\n';

const o = (book: number, chapter: number, verse: number) => bibleOrd({ book, chapter, verse });

describe('versification', () => {
  it('reads mapping lines verse by verse, skipping comments and unknown books', () => {
    const m = parseVrs(ENG);
    expect(m.get(o(19, 3, 0))).toBe(o(19, 3, 1));
    expect(m.get(o(19, 3, 8))).toBe(o(19, 3, 9));
    expect(m.has(o(44, 19, 41))).toBe(false);
    expect(parseVrs(LXX).size).toBe(9 + 18 + 6);
  });

  it('lets a later line win over a verse mapped to a title', () => {
    expect(parseVrs(LXX).get(o(19, 9, 22))).toBe(o(19, 10, 1));
  });

  it('maps Hebrew and Greek numbering to English through the original', () => {
    const rules = compileRules({ eng: ENG, lxx: LXX, org: ORG });
    // Hebrew: the psalm title is verse 1, so verse 2 is English verse 1.
    expect(kjvOrd(rules, 'MT', o(19, 3, 2))).toBe(o(19, 3, 1));
    expect(kjvOrd(rules, 'MT', o(39, 3, 19))).toBe(o(39, 4, 1));
    expect(kjvOrd(rules, 'MT', o(29, 4, 21))).toBe(o(29, 3, 21));
    // Septuagint: Psalm 9:22 is English Psalm 10:1; Psalm 22 is Psalm 23.
    expect(kjvOrd(rules, 'LXX', o(19, 9, 22))).toBe(o(19, 10, 1));
    expect(kjvOrd(rules, 'LXX', o(19, 22, 2))).toBe(o(19, 23, 2));
    // Unmapped verses keep their number; KJV editions have no rules.
    expect(kjvOrd(rules, 'LXX', o(43, 3, 16))).toBe(o(43, 3, 16));
    expect(kjvOrd(rules, 'KJV', o(19, 3, 2))).toBe(o(19, 3, 2));
  });

  it('stores runs of verses that shift alike as one rule', () => {
    const rules = compileRules({ eng: ENG, lxx: LXX, org: ORG });
    const psalm23 = rules.filter((r) => r.scheme === 'LXX' && r.from === o(19, 22, 1));
    expect(psalm23).toEqual([
      { scheme: 'LXX', from: o(19, 22, 1), to: o(19, 22, 6), kjvStart: o(19, 23, 1) },
    ]);
  });
});
