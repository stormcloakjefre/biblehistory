/**
 * Does a quotation in the writing still match what was cited (§6.5, 2.2)?
 *
 *   exact     the same words (spacing and quote marks aside)
 *   adapted   shortened with an ellipsis or changed in [brackets], and every
 *             remaining piece is the source's, in order: allowed, but worth a look
 *   changed   the words differ from the source
 *   missing   no quoted words were found next to the citation
 */
import type { PMNode } from './ydoc.ts';

export type QuotationMatch = 'exact' | 'adapted' | 'changed' | 'missing';

const norm = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

const GAP = /\s*(?:…|\.\s?\.\s?\.|\[[^\]]*\])\s*/g;

export function compareQuotation(inText: string | null, source: string): QuotationMatch {
  if (inText === null || !inText.trim()) return 'missing';
  const a = norm(inText);
  const b = norm(source);
  if (a === b) return 'exact';
  if (!GAP.test(a)) return 'changed';
  GAP.lastIndex = 0;
  const pieces = a
    .split(GAP)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => /[\p{L}\p{N}]/u.test(p));
  if (!pieces.length) return 'changed';
  const hay = b.toLowerCase();
  let from = 0;
  for (const p of pieces) {
    const at = hay.indexOf(p, from);
    if (at < 0) return 'changed';
    from = at + p.length;
  }
  return 'adapted';
}

/** The quoted words next to each citation in a document, in reading order. */
export interface QuotedAt {
  citationId: string;
  /** The words in quotation marks just before it, or the block quotation it ends; null if none. */
  text: string | null;
}

const textOf = (n: PMNode): string =>
  n.type === 'text'
    ? (n.text ?? '')
    : n.type === 'hardBreak'
      ? '\n'
      : (n.content ?? []).map(textOf).join('');

export function quotationsInDoc(doc: PMNode): QuotedAt[] {
  const out: QuotedAt[] = [];
  const walk = (n: PMNode, quote: PMNode | null) => {
    const inQuote = n.type === 'blockquote' ? n : quote;
    if (n.type === 'paragraph' || n.type === 'heading') {
      let before = '';
      for (const c of n.content ?? []) {
        if (c.type === 'citation') {
          const id = c.attrs?.citationId;
          if (typeof id === 'string') out.push({ citationId: id, text: quoted(before, inQuote) });
          before = '';
        } else before += textOf(c);
      }
      return;
    }
    for (const c of n.content ?? []) walk(c, inQuote);
  };
  walk(doc, null);
  return out;
}

function quoted(before: string, block: PMNode | null): string | null {
  const t = before.replace(/[\s,.;:]+$/, '');
  const close = t.lastIndexOf('”') === t.length - 1 ? '”' : t.endsWith('"') ? '"' : null;
  if (close) {
    const open = close === '”' ? t.lastIndexOf('“') : t.lastIndexOf('"', t.length - 2);
    if (open >= 0) return t.slice(open + 1, t.length - 1);
  }
  if (block) {
    const paras = (block.content ?? []).map(textOf).filter((p) => p.trim());
    return paras.join('\n') || null;
  }
  return null;
}
