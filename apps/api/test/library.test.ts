/**
 * Import a small Bible edition and a small private ThML volume through the
 * real loader, then read them back through the API as each user.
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
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const TERMS = { bytes: enc('<p>Public domain.</p>'), filename: 'copr.htm', mediaType: 'text/html' };

const bibleEntry: CatalogueEntry = {
  key: 'test-bible',
  format: 'usfm-zip',
  sourceUrl: 'https://example.org/test.zip',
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
const bibleFile = (v16: string): Fetched => ({
  original: { bytes: enc(v16), filename: 'test.zip', mediaType: 'application/zip' },
  terms: TERMS,
  edition: parseUsfmEdition([
    {
      name: 'JHN.usfm',
      content: `\\id JHN\n\\h John\n\\c 3\n\\p\n\\v 16 ${v16}\n\\v 17 For God sent not.`,
    },
  ]),
});

const thmlEntry: CatalogueEntry = {
  key: 'test-fathers',
  format: 'thml',
  sourceUrl: 'https://example.org/fathers.xml',
  terms: { url: 'https://example.org/terms.html' },
  work: { title: 'Tractates', kind: 'patristic', originalLanguage: 'la' },
  edition: { title: 'Test Fathers', abbreviation: 'TF', language: 'en', ftsConfig: 'english' },
  rights: {
    status: 'licensed',
    basis: 'Test: non-profit terms',
    attribution: 'From a test library.',
  },
  ownerPrivate: true,
};
const thmlXml = `<ThML><ThML.body><pb n="12"/><div1 title="Tractate I" type="Tractate" id="ii">
  <p id="ii-p1">In the beginning <pb n="13"/>was the Word.</p></div1></ThML.body></ThML>`;

describe.skipIf(!integrationEnabled)('library import and reader (integration)', () => {
  let h: Harness;
  let storage: string;
  let owner: string;
  let member: string;

  beforeAll(async () => {
    h = await startHarness();
    storage = await mkdtemp(join(tmpdir(), 'rlw-storage-'));
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
  });
  afterAll(async () => {
    await h?.close();
    await rm(storage, { recursive: true, force: true });
  });

  const get = (url: string, cookie: string) => h.app.inject({ url, headers: { cookie } });

  it('loads an edition once, and refuses a changed source', async () => {
    const first = await loadEdition(
      h.admin,
      bibleEntry,
      bibleFile('For God so loved the world.'),
      storage,
    );
    expect(first).toMatchObject({ status: 'loaded', passages: 2, sections: 2 });
    expect(
      await loadEdition(h.admin, bibleEntry, bibleFile('For God so loved the world.'), storage),
    ).toEqual({
      status: 'unchanged',
      editionId: (first as { editionId: string }).editionId,
    });
    await expect(
      loadEdition(h.admin, bibleEntry, bibleFile('Changed text.'), storage),
    ).rejects.toThrow(/reconciliation/);
    const { rows } = await h.admin.query(
      `select canon_range::text as r, text_hash is not null as hashed from library.passage where passage_key = 'John.3.16'`,
    );
    expect(rows).toEqual([{ r: '[43003016,43003017)', hashed: true }]);
  });

  it('keeps an owner-private edition out of other accounts', async () => {
    const thml: Fetched = {
      original: { bytes: enc(thmlXml), filename: 'fathers.xml', mediaType: 'application/xml' },
      terms: { ...TERMS, filename: 'terms.html' },
      edition: parseThml(thmlXml),
    };
    expect(await loadEdition(h.admin, thmlEntry, thml, storage)).toMatchObject({
      status: 'loaded',
      pages: 2,
    });

    const mine = (await get('/api/library/editions', owner)).json().editions;
    const theirs = (await get('/api/library/editions', member)).json().editions;
    expect(mine.map((e: { abbreviation: string }) => e.abbreviation).sort()).toEqual(['TB', 'TF']);
    expect(theirs.map((e: { abbreviation: string }) => e.abbreviation)).toEqual(['TB']);

    const tf = mine.find((e: { abbreviation: string }) => e.abbreviation === 'TF');
    expect(tf).toMatchObject({ private: true, attribution_text: 'From a test library.' });
    expect((await get(`/api/library/editions/${tf.id}/sections`, member)).statusCode).toBe(404);
  });

  it('serves sections and passages with page labels', async () => {
    const tf = (await get('/api/library/editions', owner))
      .json()
      .editions.find((e: { abbreviation: string }) => e.abbreviation === 'TF');
    const { sections } = (await get(`/api/library/editions/${tf.id}/sections`, owner)).json();
    expect(sections).toMatchObject([{ kind: 'tractate', title: 'Tractate I', has_text: true }]);
    const res = (
      await get(`/api/library/editions/${tf.id}/sections/${sections[0].id}/passages`, owner)
    ).json();
    expect(res.passages).toMatchObject([
      { passage_key: 'ii-p1', text: 'In the beginning was the Word.', page_start: 0, page_end: 1 },
    ]);
    expect(res.pages).toEqual({ 0: '12', 1: '13' });
  });
});
