import { describe, expect, it } from 'vitest';
import {
  codePointLength,
  codePointToUtf16,
  isNfc,
  sliceCodePoints,
  utf16ToCodePoint,
} from './text.ts';

const greek = 'Ἐν ἀρχῇ ἦν ὁ λόγος'.normalize('NFC');
// U+1D49C (mathematical script A) is outside the BMP: 2 UTF-16 units, 1 code point.
const astral = 'a𝒜b';

describe('offset conversion', () => {
  it('is the identity for BMP text', () => {
    expect(utf16ToCodePoint(greek, 13)).toBe(13);
    expect(codePointToUtf16(greek, 13)).toBe(13);
    expect(sliceCodePoints(greek, 13, 18)).toBe('λόγος');
  });

  it('counts an astral character as one code point but two UTF-16 units', () => {
    expect(astral.length).toBe(4);
    expect(codePointLength(astral)).toBe(3);
    expect(utf16ToCodePoint(astral, 3)).toBe(2); // before 'b'
    expect(codePointToUtf16(astral, 2)).toBe(3);
    expect(sliceCodePoints(astral, 1, 2)).toBe('𝒜');
  });

  it('refuses an offset inside a surrogate pair', () => {
    expect(() => utf16ToCodePoint(astral, 2)).toThrow(/surrogate/);
  });

  it('refuses offsets outside the text', () => {
    expect(() => utf16ToCodePoint('abc', 4)).toThrow(RangeError);
    expect(() => codePointToUtf16('abc', 4)).toThrow(RangeError);
    expect(() => codePointToUtf16('abc', -1)).toThrow(RangeError);
  });

  it('round-trips every boundary', () => {
    const text = `x${astral}${greek}🙂`;
    for (let cp = 0; cp <= codePointLength(text); cp++) {
      expect(utf16ToCodePoint(text, codePointToUtf16(text, cp))).toBe(cp);
    }
  });
});

describe('normalisation', () => {
  it('detects decomposed (NFD) text, which the database rejects', () => {
    expect(isNfc(greek)).toBe(true);
    expect(isNfc(greek.normalize('NFD'))).toBe(false);
    // NFD splits accents into separate code points, which would shift every offset.
    expect(codePointLength(greek.normalize('NFD'))).toBeGreaterThan(codePointLength(greek));
  });
});
