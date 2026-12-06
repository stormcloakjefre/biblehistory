/**
 * Offsets in this project are Unicode code points into NFC-normalised passage
 * text: that is what PostgreSQL counts, and what anchors store. Browsers and
 * JavaScript strings count UTF-16 code units, so every offset that crosses the
 * DOM/database boundary goes through these two functions.
 */

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Width in UTF-16 units of the code point starting at `i`. */
function unitWidth(text: string, i: number): 1 | 2 {
  return isHighSurrogate(text.charCodeAt(i)) &&
    i + 1 < text.length &&
    isLowSurrogate(text.charCodeAt(i + 1))
    ? 2
    : 1;
}

/** Convert a UTF-16 offset (e.g. from a DOM Range) to a code-point offset. */
export function utf16ToCodePoint(text: string, utf16Offset: number): number {
  if (!Number.isInteger(utf16Offset) || utf16Offset < 0 || utf16Offset > text.length) {
    throw new RangeError(
      `UTF-16 offset ${utf16Offset} is outside the text (length ${text.length})`,
    );
  }
  let i = 0;
  let cp = 0;
  while (i < utf16Offset) {
    i += unitWidth(text, i);
    cp++;
  }
  if (i !== utf16Offset)
    throw new RangeError(`UTF-16 offset ${utf16Offset} splits a surrogate pair`);
  return cp;
}

/** Convert a code-point offset (as stored in anchors) to a UTF-16 offset. */
export function codePointToUtf16(text: string, codePointOffset: number): number {
  if (!Number.isInteger(codePointOffset) || codePointOffset < 0) {
    throw new RangeError(`code-point offset ${codePointOffset} is invalid`);
  }
  let i = 0;
  for (let n = 0; n < codePointOffset; n++) {
    if (i >= text.length) {
      throw new RangeError(`code-point offset ${codePointOffset} is beyond the end of the text`);
    }
    i += unitWidth(text, i);
  }
  return i;
}

/** Number of code points (what PostgreSQL's char_length returns). */
export function codePointLength(text: string): number {
  return utf16ToCodePoint(text, text.length);
}

/** Substring by code-point offsets, like PostgreSQL substr(). */
export function sliceCodePoints(text: string, start: number, end?: number): string {
  const s = codePointToUtf16(text, start);
  const e = end === undefined ? text.length : codePointToUtf16(text, end);
  return text.slice(s, e);
}

/** Passage text must be NFC-normalised (the database enforces this too). */
export function isNfc(text: string): boolean {
  return text === text.normalize('NFC');
}
