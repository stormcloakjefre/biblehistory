/**
 * Links between documents and the indexes derived from a document's body
 * (architecture §3 rule 5, milestone 2.4).
 *
 * A link to another document is an inline node `docLink` holding the target's
 * id and, optionally, the id of one block in it (a heading or paragraph, see
 * blockIds). Its `label` is the target's title when the link was made, used
 * only when the target can no longer be found.
 *
 * What a document links to and cites is always read from its body, never
 * stored separately by hand, so "linked from…" and "cited in…" can't drift
 * from the text.
 */
import type { PMNode } from './ydoc.ts';

export interface DocLink {
  documentId: string;
  /** '' for the whole document. */
  blockId: string;
}

export interface DocumentRefs {
  /** Each target once, in reading order. */
  links: DocLink[];
  /** Citation id → number of times it occurs. */
  citations: Map<string, number>;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** The links and citations in a document's body. */
export function documentRefs(doc: PMNode): DocumentRefs {
  const links: DocLink[] = [];
  const seen = new Set<string>();
  const citations = new Map<string, number>();
  const walk = (n: PMNode) => {
    if (n.type === 'docLink') {
      const documentId = str(n.attrs?.documentId);
      const blockId = str(n.attrs?.blockId);
      const key = `${documentId}#${blockId}`;
      if (documentId && !seen.has(key)) {
        seen.add(key);
        links.push({ documentId, blockId });
      }
    } else if (n.type === 'citation') {
      const id = str(n.attrs?.citationId);
      if (id) citations.set(id, (citations.get(id) ?? 0) + 1);
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  return { links, citations };
}

export interface Heading {
  blockId: string;
  level: number;
  text: string;
}

const textOf = (n: PMNode): string =>
  n.type === 'text' ? (n.text ?? '') : (n.content ?? []).map(textOf).join('');

/** The headings of a document that can be linked to (they have a block id). */
export function documentHeadings(doc: PMNode): Heading[] {
  const out: Heading[] = [];
  const walk = (n: PMNode) => {
    if (n.type === 'heading') {
      const blockId = str(n.attrs?.blockId);
      const text = textOf(n).replace(/\s+/g, ' ').trim();
      if (blockId && text) out.push({ blockId, level: Number(n.attrs?.level ?? 2), text });
      return;
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  return out;
}

/** The text of one block, found by its id ('' if it is gone). */
export function blockText(doc: PMNode, blockId: string): string {
  let found = '';
  const walk = (n: PMNode): boolean => {
    if (n.attrs?.blockId === blockId) {
      found = textOf(n).replace(/\s+/g, ' ').trim();
      return true;
    }
    return (n.content ?? []).some(walk);
  };
  walk(doc);
  return found;
}
