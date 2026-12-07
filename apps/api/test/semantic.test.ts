/**
 * Semantic search (4.1), with a small stand-in for the embedding model: words
 * of one meaning share a dimension, so "baptism" is near "washing" without
 * sharing a word. The real model is tried by `pnpm --filter @rlw/api embed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Embedder } from '../src/embeddings.ts';
import { indexUploads } from '../src/embeddings.ts';
import { ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

const MEANINGS: Record<string, number> = {
  baptism: 1,
  washing: 1,
  regeneration: 1,
  water: 1,
  shepherd: 2,
  shepherds: 2,
  flock: 2,
  flocks: 2,
  sheep: 2,
  king: 3,
  kings: 3,
  nations: 3,
  rule: 3,
};
let calls = 0;
const fake: Embedder = {
  modelId: 1,
  dims: 384,
  async embed(texts) {
    calls += texts.length;
    return texts.map((t) => {
      const v = new Array(384).fill(0);
      for (const w of t.toLowerCase().match(/\p{L}+/gu) ?? []) {
        const d = MEANINGS[w];
        if (d) v[d] += 1;
      }
      v[0] = 0.01;
      const n = Math.hypot(...v);
      return v.map((x) => x / n);
    });
  },
};

describe.skipIf(!integrationEnabled)('semantic search (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;

  beforeAll(async () => {
    h = await startHarness({ embedder: fake });
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
  });
  afterAll(() => h?.close());

  const pad = ' And so it was in every age, as the old writers tell us at length.'.repeat(16);
  const PARAS = [
    `The washing of regeneration renews the soul.${pad}`,
    `Shepherds keep watch over their flocks by night.${pad}`,
    `Kings rule over the nations of the earth.${pad}`,
  ];
  const search = (cookie: string, q: string, mode = 'hybrid') =>
    h.app.inject({
      url: `/api/library/search?${new URLSearchParams({ q, mode })}`,
      headers: { cookie },
    });

  it('indexes an upload and finds passages by meaning as well as by words', async () => {
    const up = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${new URLSearchParams({ filename: 'ages.txt', rights: 'personal_copy' })}`,
      headers: { cookie: owner, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(PARAS.join('\n\n')),
    });
    const id = up.json().id as string;
    await ingesting.get(id);
    const passages = (
      await h.admin.query<{ id: string }>(
        'select id from library.passage where edition_id = $1 order by seq',
        [id],
      )
    ).rows;

    expect(await indexUploads(h.db, fake, console)).toBe(1);
    const chunks = await h.admin.query(
      'select start_passage_id, end_passage_id from ai.library_chunk where edition_id = $1',
      [id],
    );
    expect(chunks.rows).toHaveLength(3);
    // Up to date: nothing more to do.
    expect(await indexUploads(h.db, fake, console)).toBe(0);

    // No word in common with the first paragraph, but the same meaning.
    const baptism = (await search(owner, 'baptism')).json().hits;
    expect(baptism[0]).toMatchObject({ id: passages[0]?.id, match: 'meaning' });
    expect(baptism[0].snippet).toContain('washing of regeneration');
    // Words and meaning agree.
    const shepherds = (await search(owner, 'shepherds')).json().hits;
    expect(shepherds[0]).toMatchObject({ id: passages[1]?.id, match: 'both' });
    // Words only, when asked.
    expect((await search(owner, 'baptism', 'words')).json().hits).toEqual([]);
    // Someone else's upload is not found by meaning either.
    expect((await search(member, 'baptism')).json().hits).toEqual([]);

    // A correction: only the chunk that changed is embedded again.
    const before = calls;
    const fix = await h.app.inject({
      method: 'POST',
      url: `/api/library/passages/${passages[2]?.id}/text`,
      headers: { cookie: owner },
      payload: { text: PARAS[2]?.replace('Kings', 'Princes'), text_version: 1 },
    });
    expect(fix.statusCode).toBe(200);
    expect(await indexUploads(h.db, fake, console)).toBe(1);
    expect(calls - before).toBe(1);
  });
});
