/**
 * Research tools (4.4) with a stand-in provider: comparing authors on a
 * passage, summarising a section, and suggestions for what is being written.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CatalogueEntry,
  type Fetched,
  loadEdition,
  parseThml,
  parseUsfmEdition,
} from '@rlw/importers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Adapter, AskRequest } from '../src/ask.ts';
import type { Embedder } from '../src/embeddings.ts';
import { indexUploads } from '../src/embeddings.ts';
import { ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, OWNER, startHarness } from './harness.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const TERMS = { bytes: enc('<p>Public domain.</p>'), filename: 'copr.htm', mediaType: 'text/html' };

const bible: CatalogueEntry = {
  key: 'r-bible',
  format: 'usfm-zip',
  sourceUrl: 'https://example.org/b.zip',
  terms: { inZip: 'copr.htm' },
  work: { title: 'The Holy Bible', kind: 'scripture', originalLanguage: 'hbo', refScheme: 'osis' },
  edition: {
    title: 'Test Bible',
    abbreviation: 'TB',
    language: 'en',
    ftsConfig: 'english',
    versification: 'KJV',
  },
  rights: { status: 'public_domain', basis: 'Test fixture' },
};
const fathers: CatalogueEntry = {
  key: 'r-fathers',
  format: 'thml',
  sourceUrl: 'https://example.org/f.xml',
  terms: { url: 'https://example.org/terms.html' },
  work: { title: 'Tractates on John', kind: 'patristic', originalLanguage: 'la' },
  edition: { title: 'Tractates on John', abbreviation: 'Tr', language: 'en', ftsConfig: 'english' },
  rights: { status: 'public_domain', basis: 'Test fixture' },
};
const thml = `<ThML><ThML.body><div1 title="Tractate XII" type="Tractate" id="xii">
  <p id="xii-p1">God so loved the world that He gave His Son, not to judge but to heal.</p>
  <p id="xii-p2">There are two births: one of earth, the other of heaven.</p></div1></ThML.body></ThML>`;

const MEANINGS: Record<string, number> = {
  shepherd: 1,
  shepherds: 1,
  flock: 1,
  flocks: 1,
  sheep: 1,
};
const fake: Embedder = {
  modelId: 1,
  dims: 384,
  async embed(texts) {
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

describe.skipIf(!integrationEnabled)('research tools (integration)', () => {
  let h: Harness;
  let owner: string;
  let storage: string;
  const seen: AskRequest[] = [];
  const groq: Adapter = {
    async complete(_m, req) {
      seen.push(req);
      const last = req.sources.at(-1)?.handle as string;
      return {
        text: `Augustine reads it as healing [${last}].`,
        evidence: [{ handle: last, quote: 'not to judge but to heal' }],
        inputTokens: 100,
        outputTokens: 20,
      };
    },
  };

  beforeAll(async () => {
    h = await startHarness({ embedder: fake, adapters: { 'openai-compatible': groq } });
    owner = await h.signIn(OWNER);
    storage = await mkdtemp(join(tmpdir(), 'rlw-storage-'));
    await loadEdition(
      h.admin,
      bible,
      {
        original: { bytes: enc('x'), filename: 'b.zip', mediaType: 'application/zip' },
        terms: TERMS,
        edition: parseUsfmEdition([
          {
            name: 'JHN.usfm',
            content:
              '\\id JHN\n\\h John\n\\c 3\n\\p\n\\v 16 For God so loved the world.\n\\v 17 For God sent not.',
          },
        ]),
      } satisfies Fetched,
      storage,
    );
    await loadEdition(
      h.admin,
      fathers,
      {
        original: { bytes: enc(thml), filename: 'f.xml', mediaType: 'application/xml' },
        terms: { ...TERMS, filename: 'terms.html' },
        edition: parseThml(thml),
      } satisfies Fetched,
      storage,
    );
    // The commentary on John 3:16 is tied to the verse.
    await h.admin.query(
      `update library.passage set canon_range = '[43003016,43003017)' where text like 'God so loved%'`,
    );
  });
  afterAll(async () => {
    await h?.close();
    await rm(storage, { recursive: true, force: true });
  });

  const ask = (payload: object) =>
    h.app.inject({ method: 'POST', url: '/api/ai/ask', headers: { cookie: owner }, payload });
  const id = async (sql: string) =>
    (await h.admin.query<{ id: string }>(sql)).rows[0]?.id as string;

  it('compares what the authors say about a passage', async () => {
    const verse = await id(`select id from library.passage where passage_key = 'John.3.16'`);
    const res = await ask({ task: { kind: 'compare', passage_id: verse } });
    expect(res.statusCode, res.body).toBe(200);
    const req = seen.at(-1) as AskRequest;
    expect(req.system).toMatch(/comparison of authors/);
    expect(req.question).toMatch(/What do the authors in my library say about TB John\.3\.16/);
    expect(req.sources.map((s) => s.handle)).toEqual(['P1', 'P2']);
    expect(req.sources[0]?.text).toBe('For God so loved the world.');
    expect(req.sources[1]?.title).toMatch(/^Tr /);
    const msg = res.json().message;
    expect(msg.content).toBe('Augustine reads it as healing [1].');
    expect(msg.evidence[0]).toMatchObject({
      quote_verified: true,
      exact: 'not to judge but to heal',
    });
  });

  it('says so when no author discusses the passage', async () => {
    const n = seen.length;
    const verse = await id(`select id from library.passage where passage_key = 'John.3.17'`);
    const res = await ask({ task: { kind: 'compare', passage_id: verse } });
    expect(res.json().message.content).toMatch(/No other author/);
    expect(seen.length).toBe(n);
  });

  it('summarises a section from its own text', async () => {
    const section = await id(
      `select id from library.section where title like 'Tractate XII%' or label like 'Tractate XII%'`,
    );
    const res = await ask({ task: { kind: 'summarize', section_id: section } });
    expect(res.statusCode, res.body).toBe(200);
    const req = seen.at(-1) as AskRequest;
    expect(req.system).toMatch(/summary of one section/);
    expect(req.sources.map((s) => s.text).join('\n')).toContain('two births');
    expect(res.json().message.evidence[0].quote_verified).toBe(true);
    // A missing section is not found.
    const none = await ask({
      task: { kind: 'summarize', section_id: '00000000-0000-4000-8000-000000000000' },
    });
    expect(none.statusCode).toBe(404);
  });

  it('suggests passages for what is being written, leaving out what is cited', async () => {
    const up = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${new URLSearchParams({ filename: 's.txt', rights: 'personal_copy' })}`,
      headers: { cookie: owner, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(
        'Shepherds keep watch over their flocks by night.\n\nKings rule the nations.',
      ),
    });
    await ingesting.get(up.json().id as string);
    await indexUploads(h.db, fake, console);
    const doc = (
      await h.admin.query<{ id: string }>(
        `insert into writing.document (user_id, kind, title, content_text)
         values ($1, 'sermon', 'The good shepherd', 'A sermon on how a shepherd seeks the one lost sheep of the flock, and what that means.')
         returning id`,
        [h.ownerId],
      )
    ).rows[0]?.id as string;
    const get = () =>
      h.app.inject({ url: `/api/ai/suggestions?document_id=${doc}`, headers: { cookie: owner } });
    const first = (await get()).json().suggestions;
    expect(first[0]?.snippet).toContain('Shepherds keep watch');
    expect(first[0]).toMatchObject({ edition_id: up.json().id });

    // Once the document cites it, it is no longer suggested.
    const passage = first[0].passage_id as string;
    const anchor = await id(`
      insert into study.anchor (user_id, edition_id, start_passage_id, start_offset, end_passage_id,
                                end_offset, exact, start_text_version, end_text_version)
      select '${h.ownerId}', edition_id, id, 0, id, 9, 'Shepherds', text_version, text_version
        from library.passage where id = '${passage}' returning id`);
    const citation = await id(`
      insert into writing.citation (user_id, anchor_id, kind)
      values ('${h.ownerId}', '${anchor}', 'reference') returning id`);
    await h.admin.query(
      'insert into writing.document_citation (document_id, citation_id) values ($1, $2)',
      [doc, citation],
    );
    const after = (await get()).json().suggestions;
    expect(after.map((x: { passage_id: string }) => x.passage_id)).not.toContain(passage);
  });
});
