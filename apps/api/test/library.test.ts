/**
 * Import a small Bible edition and a small private ThML volume through the
 * real loader, then read them back through the API as each user.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CatalogueEntry,
  EXTERNAL_RESOURCES,
  type Fetched,
  loadEdition,
  loadExternalResources,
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
      markupUpdated: 0,
    });
    // A newer importer reading more from the same file (Strong's numbers) adds
    // that to the markup, leaving the text alone.
    const same = bibleFile('For God so loved the world.');
    const richer = bibleFile('For \\w God|strong="G2316"\\w* so loved the world.');
    expect(
      await loadEdition(h.admin, bibleEntry, { ...same, edition: richer.edition }, storage),
    ).toMatchObject({ status: 'unchanged', markupUpdated: 1 });
    const v16 = (
      await h.admin.query(
        `select text, markup from library.passage where passage_key = 'John.3.16'`,
      )
    ).rows[0];
    expect(v16.text).toBe('For God so loved the world.');
    expect(v16.markup).toContainEqual({
      start: 4,
      end: 7,
      type: 'word',
      attrs: { strong: 'G2316' },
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

  it('packages a whole edition for offline reading, with a version that tracks corrections', async () => {
    const editions = (await get('/api/library/editions', owner)).json().editions;
    const tf = editions.find((e: { abbreviation: string }) => e.abbreviation === 'TF');
    const res = await get(`/api/library/editions/${tf.id}/package`, owner);
    expect(res.statusCode).toBe(200);
    const pkg = res.json();
    expect(pkg.edition).toMatchObject({ id: tf.id, abbreviation: 'TF', private: true });
    expect(pkg.sections.length).toBeGreaterThan(0);
    expect(pkg.passages[0]).toMatchObject({
      text: 'In the beginning was the Word.',
      text_version: 1,
      section_id: pkg.sections[0].id,
    });
    expect(pkg.pages).toEqual([
      { page_index: 0, page_label: '12' },
      { page_index: 1, page_label: '13' },
    ]);

    // Another account can neither download it nor learn its version.
    expect((await get(`/api/library/editions/${tf.id}/package`, member)).statusCode).toBe(404);
    expect(
      (await get(`/api/library/package-versions?ids=${tf.id}`, member)).json().versions,
    ).toEqual({});

    // A correction changes the version, so a device knows to update its copy.
    const versions = async () =>
      (await get(`/api/library/package-versions?ids=${tf.id}`, owner)).json().versions[tf.id];
    const before = await versions();
    expect(before).toBe(pkg.version);
    await h.admin.query(
      'update library.passage set text_version = text_version + 1 where id = $1',
      [pkg.passages[0].id],
    );
    expect(await versions()).not.toBe(before);
  });

  it('gives the content hash of an edition for an export manifest', async () => {
    const editions = (await get('/api/library/editions', owner)).json().editions;
    const tf = editions.find((e: { abbreviation: string }) => e.abbreviation === 'TF');
    const manifest = async (cookie: string) =>
      (await get(`/api/library/manifest?ids=${tf.id}`, cookie)).json().editions;
    const [first] = await manifest(owner);
    // sha256 over each passage's sha256, in reading order.
    const { rows } = await h.admin.query(
      'select text from library.passage where edition_id = $1 order by seq',
      [tf.id],
    );
    const { createHash } = await import('node:crypto');
    const expected = createHash('sha256')
      .update(Buffer.concat(rows.map((r) => createHash('sha256').update(r.text).digest())))
      .digest('hex');
    expect(first).toMatchObject({ id: tf.id, content_hash: expected, passages: rows.length });
    expect(await manifest(member)).toEqual([]);
    await h.admin.query(
      "update library.passage set text = text || ' ' where edition_id = $1 and seq = (select min(seq) from library.passage where edition_id = $1)",
      [tf.id],
    );
    expect((await manifest(owner))[0].content_hash).not.toBe(expected);
  });

  it('gathers a passage guide: the verse in each Bible, and what cites it', async () => {
    const xml = `<ThML><ThML.body><div1 title="Homily I" type="Homily" id="h1">
      <p id="h1-p1">Of <scripRef passage="John 3:16" osisRef="Bible:John.3.16">this verse</scripRef> much is said.</p>
      <p id="h1-p2">The whole of <scripRef osisRef="Bible:John.3">the chapter</scripRef> teaches it.</p>
      <p id="h1-p3">And <scripRef osisRef="Bible:Gen.1.1">Genesis</scripRef> is elsewhere.</p>
    </div1></ThML.body></ThML>`;
    const entry: CatalogueEntry = {
      ...thmlEntry,
      key: 'test-homilies',
      work: { title: 'Homilies on John', kind: 'patristic', originalLanguage: 'grc' },
      edition: { title: 'Test Homilies', abbreviation: 'TH', language: 'en', ftsConfig: 'english' },
      rights: { status: 'public_domain', basis: 'Test fixture' },
      ownerPrivate: false,
    };
    await loadEdition(
      h.admin,
      entry,
      {
        original: { bytes: enc(xml), filename: 'homilies.xml', mediaType: 'application/xml' },
        terms: { ...TERMS, filename: 'terms.html' },
        edition: parseThml(xml),
      },
      storage,
    );
    const guide = (
      await get(`/api/library/guide?ref=${encodeURIComponent('Jn 3:16')}`, member)
    ).json();
    expect(guide.label).toBe('John 3:16');
    expect(guide.editions).toEqual([
      expect.objectContaining({
        abbreviation: 'TB',
        passages: [expect.objectContaining({ passage_key: 'John.3.16' })],
      }),
    ]);
    expect(guide.cross_references).toEqual([]);
    // Cross-references, strongest first, with their text where the Bible has it.
    await h.admin.query(
      `insert into library.dataset (key, title, source_url, license_name, rights_basis,
         attribution_text, sha256, storage_key, byte_size, terms_sha256, terms_storage_key)
       values ('test-xrefs', 'Test cross references', 'https://example.org/x.zip', 'CC BY',
         'Test fixture', 'Test.', '\\x00', 'k', 1, '\\x00', 'k')`,
    );
    await h.admin.query(
      `insert into library.cross_reference (dataset, from_ord, to_range, votes) values
         ('test-xrefs', 43003016, '[43003017,43003017]', 10),
         ('test-xrefs', 43003016, '[45005008,45005008]', 50),
         ('test-xrefs', 43003016, '[1002004,1003001]', 5),
         ('test-xrefs', 43003016, '[43003016,43003016]', 9),
         ('test-xrefs', 43003016, '[66001001,66001001]', -3),
         ('test-xrefs', 43003017, '[19023001,19023001]', 8)`,
    );
    const withRefs = (await get('/api/library/guide?ref=John.3.16', member)).json();
    const none = { text: null, edition_id: null, section_id: null, passage_id: null };
    expect(withRefs.cross_references).toEqual([
      { ref: 'Rom.5.8', label: 'Romans 5:8', votes: 50, ...none },
      {
        ref: 'John.3.17',
        label: 'John 3:17',
        votes: 10,
        text: 'For God sent not.',
        edition_id: withRefs.editions[0].edition_id,
        section_id: withRefs.editions[0].section_id,
        passage_id: expect.any(String),
      },
      { ref: 'Gen.2.4', label: 'Genesis 2:4–3:1', votes: 5, ...none },
    ]);
    expect(guide.discussed.map((d: { text: string; exact: boolean }) => [d.text, d.exact])).toEqual(
      [
        ['Of this verse much is said.', true],
        ['The whole of the chapter teaches it.', false],
      ],
    );
    // A re-import that drops a reference drops it from the guide too.
    await h.admin.query(
      `update library.passage set markup = '[]' where passage_key = 'h1-p1'
         and edition_id = (select id from library.edition where abbreviation = 'TH')`,
    );
    const after = (await get('/api/library/guide?ref=John.3.16', member)).json();
    expect(after.discussed).toHaveLength(1);
    expect((await get('/api/library/guide?ref=grace', member)).statusCode).toBe(400);
  });

  it("studies a word by its Strong's number: the lexicon, and where the Bible uses it", async () => {
    const entry: CatalogueEntry = {
      ...bibleEntry,
      key: 'test-strongs',
      edition: { ...bibleEntry.edition, title: 'Test Strongs', abbreviation: 'TS' },
    };
    const usfm = `\\id JHN\n\\c 1\n\\p\n\\v 1 In the beginning was the \\w Word|strong="G3056"\\w*, and the \\w Word|strong="G3056"\\w* was with God.\n\\v 2 The same was in the beginning.\n\\c 2\n\\p\n\\v 22 they believed the \\w saying|strong="G03056"\\w*.`;
    await loadEdition(
      h.admin,
      entry,
      {
        original: { bytes: enc(usfm), filename: 's.zip', mediaType: 'application/zip' },
        terms: TERMS,
        edition: parseUsfmEdition([{ name: 'JHN.usfm', content: usfm }]),
      },
      storage,
    );
    expect((await get('/api/library/word?strong=G3056', member)).json()).toMatchObject({
      entry: null,
      count: 3,
    });
    await h.admin.query(
      `insert into library.dataset (key, title, source_url, license_name, rights_basis,
         attribution_text, share_alike, sha256, storage_key, byte_size, terms_sha256, terms_storage_key)
       values ('test-greek-lexicon', 'Test lexicon', 'https://example.org/g.js', 'CC BY-SA',
         'Test fixture', 'Test lexicon.', true, '\\x00', 'k', 1, '\\x00', 'k')`,
    );
    await h.admin.query(
      `insert into library.lexicon_entry (strong, dataset, lemma, transliteration, definition, kjv_usage)
       values ('G3056', 'test-greek-lexicon', 'λόγος', 'lógos', 'something said', 'word, saying')`,
    );
    const word = (await get('/api/library/word?strong=g03056', member)).json();
    expect(word.entry).toMatchObject({
      strong: 'G3056',
      lemma: 'λόγος',
      definition: 'something said',
      attribution: 'Test lexicon.',
    });
    expect(word.edition.abbreviation).toBe('TS');
    expect(word.renderings).toEqual([
      { text: 'word', count: 2 },
      { text: 'saying', count: 1 },
    ]);
    expect(
      word.occurrences.map((o: { label: string; spans: number[][] }) => [o.label, o.spans]),
    ).toEqual([
      [
        'John 1:1',
        [
          [25, 29],
          [39, 43],
        ],
      ],
      ['John 2:22', [[18, 24]]],
    ]);
    expect((await get('/api/library/word?strong=G9999', member)).statusCode).toBe(404);
    expect((await get('/api/library/word?strong=grace', member)).statusCode).toBe(400);
  });

  it('packs the cross-references and lexicons for study offline', async () => {
    const pack = (await get('/api/library/study-pack', member)).json();
    expect(pack.version).toMatch(/^[0-9a-f]{32}$/);
    expect(pack.datasets.map((d: { key: string }) => d.key)).toContain('test-greek-lexicon');
    expect(pack.lexicon).toContainEqual(
      expect.objectContaining({ strong: 'G3056', lemma: 'λόγος', attribution: 'Test lexicon.' }),
    );
    // Flat quadruples: from, first, last, votes (only pairs readers voted for).
    expect(pack.cross_references.length % 4).toBe(0);
    expect((await get('/api/library/study-pack?version_only=1', member)).json()).toEqual({
      version: pack.version,
    });
  });
});

describe.skipIf(!integrationEnabled)('reference jump and search (integration)', () => {
  let h: Harness;
  let storage: string;
  let cookie: string;
  let bible: string;
  let greek: string;

  const greekEntry: CatalogueEntry = {
    ...bibleEntry,
    key: 'test-greek',
    work: { ...bibleEntry.work, title: 'The New Testament' },
    edition: {
      title: 'Test Greek',
      abbreviation: 'TG',
      language: 'grc',
      ftsConfig: 'simple',
      versification: 'KJV',
    },
  };
  const psalms: CatalogueEntry = {
    ...bibleEntry,
    key: 'test-lxx',
    work: { ...bibleEntry.work, title: 'The Septuagint' },
    edition: {
      title: 'Test LXX',
      abbreviation: 'TL',
      language: 'en',
      ftsConfig: 'english',
      versification: 'LXX',
    },
  };
  const usfm = (name: string, content: string, bytes: string): Fetched => ({
    original: { bytes: enc(bytes), filename: 'x.zip', mediaType: 'application/zip' },
    terms: TERMS,
    edition: parseUsfmEdition([{ name, content }]),
  });

  beforeAll(async () => {
    h = await startHarness();
    storage = await mkdtemp(join(tmpdir(), 'rlw-storage-'));
    cookie = await h.signIn(OWNER);
    bible = (
      (await loadEdition(
        h.admin,
        bibleEntry,
        usfm(
          'JHN.usfm',
          '\\id JHN\n\\c 3\n\\p\n\\v 16 For God so loved the world.\n\\v 17-18 For God sent not his Son.',
          'a',
        ),
        storage,
      )) as { editionId: string }
    ).editionId;
    greek = (
      (await loadEdition(
        h.admin,
        greekEntry,
        usfm('JHN.usfm', '\\id JHN\n\\c 1\n\\p\n\\v 1 Ἐν ἀρχῇ ἦν ὁ λόγος.', 'b'),
        storage,
      )) as { editionId: string }
    ).editionId;
    await loadEdition(
      h.admin,
      psalms,
      usfm(
        'PSA.usfm',
        '\\id PSA\n\\c 22\n\\p\n\\v 1 A Psalm of David. The Lord tends me as a shepherd.\n\\v 2 In a place of green grass.\n\\c 50\n\\p\n\\v 1 Have mercy upon me, O God.',
        'c',
      ),
      storage,
    );
    await loadEdition(
      h.admin,
      {
        ...bibleEntry,
        key: 'test-kjv-psalms',
        edition: { ...bibleEntry.edition, title: 'Test Psalter', abbreviation: 'TP' },
      },
      usfm(
        'PSA.usfm',
        '\\id PSA\n\\c 23\n\\p\n\\v 1 The Lord is my shepherd.\n\\v 2 He maketh me to lie down in green pastures.',
        'd',
      ),
      storage,
    );
  });
  afterAll(async () => {
    await h?.close();
    await rm(storage, { recursive: true, force: true });
  });

  const get = (url: string) => h.app.inject({ url, headers: { cookie } });

  it('locates a reference, including a verse inside a bridge', async () => {
    const res = (
      await get(`/api/library/editions/${bible}/locate?ref=${encodeURIComponent('jn 3:18')}`)
    ).json();
    expect(res).toMatchObject({ passage_key: 'John.3.17-18', label: 'John 3:18', mapped_to: null });
    expect((await get(`/api/library/editions/${bible}/locate?ref=grace`)).statusCode).toBe(400);
    const missing = await get(`/api/library/editions/${bible}/locate?ref=Gen+1:1`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: 'not_in_edition', label: 'Genesis 1:1' });
  });

  it('follows Septuagint Psalm numbering', async () => {
    const lxx = (await get('/api/library/editions'))
      .json()
      .editions.find((e: { abbreviation: string }) => e.abbreviation === 'TL');
    const res = (await get(`/api/library/editions/${lxx.id}/locate?ref=Ps+51:1`)).json();
    expect(res).toMatchObject({ mapped_to: 'Psalms 50', passage_key: null });
  });

  it('lines up Septuagint and English verse numbers once the mapping is loaded', async () => {
    const all = (await get('/api/library/editions')).json().editions as {
      id: string;
      abbreviation: string;
    }[];
    const lxx = all.find((e) => e.abbreviation === 'TL')?.id as string;
    const eng = all.find((e) => e.abbreviation === 'TP')?.id as string;
    await h.admin.query(
      `insert into library.dataset (key, title, source_url, license_name, rights_basis,
         attribution_text, sha256, storage_key, byte_size, terms_sha256, terms_storage_key)
       values ('test-vrs', 'Versification', 'https://example.org', 'MIT', 'test', 'Test.',
               '\\x00', 'x', 0, '\\x00', 'x')`,
    );
    // LXX Psalm 22:1–6 is English Psalm 23:1–6.
    await h.admin.query(
      `insert into library.versification_rule (dataset, scheme, native, kjv_start)
       values ('test-vrs', 'LXX', '[19022001,19022006]', 19023001)`,
    );
    try {
      expect((await h.admin.query('select library.renumber_passages() as n')).rows[0].n).toBe('2');

      const there = (await get(`/api/library/editions/${lxx}/locate?ref=Ps+23:2`)).json();
      expect(there).toMatchObject({ passage_key: 'Ps.22.2', mapped_to: 'Psalms 22:2' });
      const back = (await get(`/api/library/editions/${eng}/locate?ref=Ps.22&from=${lxx}`)).json();
      expect(back).toMatchObject({ passage_key: null, mapped_to: 'Psalms 23' });

      const section = (await get(`/api/library/editions/${lxx}/sections`))
        .json()
        .sections.find((x: { canon_ref: string }) => x.canon_ref === 'Ps.22');
      const verses = (
        await get(`/api/library/editions/${lxx}/sections/${section.id}/passages`)
      ).json().passages;
      expect(verses.map((v: { kjv_ref?: string }) => v.kjv_ref)).toEqual(['Ps.23.1', 'Ps.23.2']);

      const guide = (await get(`/api/library/guide?ref=Ps+22:2&edition=${lxx}`)).json();
      expect(
        guide.editions.map((e: { abbreviation: string; passages: { text: string }[] }) => [
          e.abbreviation,
          e.passages.map((p) => p.text),
        ]),
      ).toEqual([
        ['TL', ['In a place of green grass.']],
        ['TP', ['He maketh me to lie down in green pastures.']],
      ]);
    } finally {
      await h.admin.query(`delete from library.dataset where key = 'test-vrs'`);
      await h.admin.query('select library.renumber_passages()');
    }
  });

  it('searches with English stemming, and Greek without accents', async () => {
    const en = (await get(`/api/library/search?q=love&edition=${bible}`)).json();
    expect(en.hits).toMatchObject([{ passage_key: 'John.3.16', abbreviation: 'TB' }]);
    expect(en.hits[0].snippet).toContain('«loved»');
    const gr = (await get(`/api/library/search?q=${encodeURIComponent('λογος')}`)).json();
    expect(gr.hits.map((x: { edition_id: string }) => x.edition_id)).toEqual([greek]);
    expect(gr.counts).toEqual({ [greek]: 1 });
  });
});

describe.skipIf(!integrationEnabled)('sources elsewhere (integration)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h?.close();
  });

  it('lists linked sources to every account, and reloading replaces the list', async () => {
    expect(await loadExternalResources(h.admin)).toBe(EXTERNAL_RESOURCES.length);
    expect(await loadExternalResources(h.admin, EXTERNAL_RESOURCES.slice(0, 2))).toBe(2);
    const res = await h.app.inject({
      url: '/api/library/elsewhere',
      headers: { cookie: await h.signIn(MEMBER) },
    });
    expect(res.json().resources).toHaveLength(2);
    expect(res.json().resources[0]).toHaveProperty('rights_status');
  });

  it('never stores the text of a linked source', () => {
    for (const r of EXTERNAL_RESOURCES) expect(Object.keys(r)).not.toContain('text');
    expect(EXTERNAL_RESOURCES.filter((r) => r.author === 'C.S. Lewis')[0]?.rightsStatus).toBe(
      'in_copyright',
    );
  });
});
