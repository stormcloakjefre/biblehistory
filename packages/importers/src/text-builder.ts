import { codePointLength } from '@rlw/core';
import type { Span } from './model.ts';

const WHITESPACE = /[ \t\r\n\f\v]+/g; // not \s: that would also eat no-break spaces

/**
 * Assembles one passage's plain text from source fragments, with formatting
 * kept as spans over code-point offsets. Whitespace is collapsed as a reader
 * would see it, and the result is NFC-normalised with the spans moved to match.
 */
export class TextBuilder {
  private raw = '';
  private len = 0;
  private spans: Span[] = [];
  private stack: { type: string; start: number; attrs?: Span['attrs'] }[] = [];

  get length() {
    return this.len;
  }

  /** True when no visible text has been added yet. */
  get empty() {
    return this.raw.trim() === '';
  }

  append(fragment: string) {
    let s = fragment.replace(WHITESPACE, ' ');
    if (s.startsWith(' ') && (this.raw === '' || this.raw.endsWith(' '))) s = s.slice(1);
    if (s === '') return;
    this.raw += s;
    this.len += codePointLength(s);
  }

  /** A zero-width mark: a footnote, a paragraph or line break before what follows. */
  point(type: string, attrs?: Span['attrs']) {
    this.spans.push({ start: this.len, end: this.len, type, ...(attrs ? { attrs } : {}) });
  }

  open(type: string, attrs?: Span['attrs']) {
    this.stack.push({ type, start: this.len, ...(attrs ? { attrs } : {}) });
  }

  /** Set the attributes of the innermost open span of this type (known only after its text, as in USFM's \\w word|strong="…"). */
  setAttrs(type: string, attrs: Span['attrs']) {
    const s = this.stack.findLast((x) => x.type === type);
    if (s) s.attrs = { ...s.attrs, ...attrs };
  }

  /** Close the innermost open span of this type, keeping it only if it has attributes. */
  closeIfAttrs(type: string) {
    const i = this.stack.findLastIndex((x) => x.type === type);
    const s = this.stack[i];
    if (!s) return;
    if (s.attrs) this.close(type);
    else this.stack.splice(i, 1);
  }

  close(type: string) {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const s = this.stack[i];
      if (s && s.type === type) {
        this.stack.splice(i, 1);
        if (this.len > s.start) {
          this.spans.push({
            start: s.start,
            end: this.len,
            type,
            ...(s.attrs ? { attrs: s.attrs } : {}),
          });
        }
        return;
      }
    }
  }

  finish(): { text: string; markup: Span[] } {
    while (this.stack.length > 0) this.close((this.stack.at(-1) as { type: string }).type);
    let raw = this.raw;
    let len = this.len;
    if (raw.endsWith(' ')) {
      raw = raw.slice(0, -1);
      len -= 1;
    }
    const clamp = (n: number) => Math.min(n, len);
    let spans = this.spans.map((s) => ({ ...s, start: clamp(s.start), end: clamp(s.end) }));

    const text = raw.normalize('NFC');
    if (text !== raw) {
      // Composition can shorten the text: move every offset to where it lands.
      const chars = Array.from(raw);
      const at = (n: number) => codePointLength(chars.slice(0, n).join('').normalize('NFC'));
      spans = spans.map((s) => ({ ...s, start: at(s.start), end: at(s.end) }));
    }
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    return { text, markup: spans };
  }
}
