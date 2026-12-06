import { describe, expect, it } from 'vitest';
import { resolveAnchorText } from './anchor.ts';

// Same fixture as db/validation scenario S1 (KJV John 2:25 – 3:2).
const passages = [
  {
    id: 'John.2.25',
    text: 'And needed not that any should testify of man: for he knew what was in man.',
  },
  {
    id: 'John.3.1',
    text: 'There was a man of the Pharisees, named Nicodemus, a ruler of the Jews:',
  },
  {
    id: 'John.3.2',
    text: 'The same came to Jesus by night, and said unto him, Rabbi, we know that thou art a teacher come from God:',
  },
];

describe('resolveAnchorText (mirrors study.resolve_text)', () => {
  it('joins a range crossing a chapter boundary with newlines', () => {
    expect(
      resolveAnchorText(
        passages,
        { passageId: 'John.2.25', offset: 51 },
        { passageId: 'John.3.2', offset: 22 },
      ),
    ).toBe(
      'he knew what was in man.\nThere was a man of the Pharisees, named Nicodemus, a ruler of the Jews:\nThe same came to Jesus',
    );
  });

  it('slices within one passage', () => {
    expect(
      resolveAnchorText(
        passages,
        { passageId: 'John.3.1', offset: 40 },
        { passageId: 'John.3.1', offset: 49 },
      ),
    ).toBe('Nicodemus');
  });

  it('allows a collapsed anchor (a pure location)', () => {
    expect(
      resolveAnchorText(
        passages,
        { passageId: 'John.3.1', offset: 5 },
        { passageId: 'John.3.1', offset: 5 },
      ),
    ).toBe('');
  });

  it('rejects reversed ranges and bad offsets', () => {
    expect(() =>
      resolveAnchorText(
        passages,
        { passageId: 'John.3.2', offset: 0 },
        { passageId: 'John.3.1', offset: 5 },
      ),
    ).toThrow(/after/);
    expect(() =>
      resolveAnchorText(
        passages,
        { passageId: 'John.3.1', offset: 0 },
        { passageId: 'John.3.1', offset: 500 },
      ),
    ).toThrow(RangeError);
  });
});
