/**
 * Retrieval chunks (milestone 4.1, architecture §5.2): runs of consecutive
 * passages of about a paragraph or two, so every semantic match maps back
 * to exact passages, and from there to an anchor and a citation.
 *
 * A chunk never splits a passage and never crosses into another section; a
 * passage longer than the target is a chunk of its own (the embedding model
 * reads its first ~500 tokens).
 */
export interface ChunkInput {
  id: string;
  text: string;
  section_id: string | null;
  kind?: string;
}

export interface Chunk {
  start: string;
  end: string;
  /** Passage ids in the chunk, in order. */
  ids: string[];
  text: string;
}

/** Bumped whenever the rule below changes, so editions are chunked again. */
export const CHUNKER_VERSION = 'passages-1';

export function chunkPassages(
  passages: readonly ChunkInput[],
  { target = 1000, max = 1600 }: { target?: number; max?: number } = {},
): Chunk[] {
  const out: Chunk[] = [];
  let cur: ChunkInput[] = [];
  let size = 0;
  const flush = () => {
    if (cur.length === 0) return;
    out.push({
      start: (cur[0] as ChunkInput).id,
      end: (cur.at(-1) as ChunkInput).id,
      ids: cur.map((p) => p.id),
      text: cur.map((p) => p.text).join('\n'),
    });
    cur = [];
    size = 0;
  };
  for (const p of passages) {
    const len = p.text.length;
    const last = cur.at(-1);
    // A new section, or adding this would go past the most a chunk holds.
    if (last && (last.section_id !== p.section_id || size + len + 1 > max)) flush();
    // A heading starts a chunk (it belongs with what follows it).
    if (p.kind === 'heading' && cur.some((c) => c.kind !== 'heading')) flush();
    cur.push(p);
    size += len + 1;
    if (size >= target && p.kind !== 'heading') flush();
  }
  flush();
  return out;
}
