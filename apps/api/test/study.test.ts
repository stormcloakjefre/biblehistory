/**
 * The reading layer through sync: anchors, highlights, bookmarks, tags and
 * reading positions pushed by one device and pulled by another.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CatalogueEntry, loadEdition, parseUsfmEdition } from '@rlw/importers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

const enc = (s: string) => new TextEncoder().encode(s);

const entry = (key: string, ownerPrivate: boolean): CatalogueEntry => ({
  key,
  format: 'usfm-zip',
  sourceUrl: `https://example.org/${key}.zip`,
  terms: { inZip: 'copr.htm' },
  work: { title: 'The Holy Bible', kind: 'scripture', originalLanguage: 'hbo', refScheme: 'osis' },
  edition: { title: key, abbreviation: key, language: 'en', ftsConfig: 'english' },
  rights: { status: 'public_domain', basis: 'Test fixture' },
  ownerPrivate,
});
const file = (key: string) => ({
  original: { bytes: enc(key), filename: `${key}.zip`, mediaType: 'application/zip' },
  terms: { bytes: enc('<p>PD</p>'), filename: 'copr.htm', mediaType: 'text/html' },
  edition: parseUsfmEdition([
    {
      name: 'JHN.usfm',
      content:
        '\\id JHN\n\\h John\n\\c 3\n\\p\n\\v 16 For God so loved the world.\n\\v 17 For God sent not.',
    },
  ]),
});

interface Passage {
  id: string;
  section_id: string;
  text: string;
  text_version: number;
}

describe.skipIf(!integrationEnabled)('reading layer sync (integration)', () => {
  let h: Harness;
  let storage: string;
  let owner: string;
  let member: string;
  let edition: string;
  let privateEdition: string;
  let v16: Passage;
  let v17: Passage;

  beforeAll(async () => {
    h = await startHarness();
    storage = await mkdtemp(join(tmpdir(), 'rlw-storage-'));
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
    edition = (
      (await loadEdition(h.admin, entry('tb', false), file('tb'), storage)) as {
        editionId: string;
      }
    ).editionId;
    privateEdition = (
      (await loadEdition(h.admin, entry('tp', true), file('tp'), storage)) as { editionId: string }
    ).editionId;
    const { rows } = await h.admin.query<Passage>(
      `select id, section_id, text, text_version from library.passage
        where edition_id = $1 order by seq`,
      [edition],
    );
    [v16, v17] = rows as [Passage, Passage];
  });
  afterAll(async () => {
    await h?.close();
    await rm(storage, { recursive: true, force: true });
  });

  const push = async (cookie: string, ...mutations: Record<string, unknown>[]) => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie },
      payload: { mutations },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { results: { status: string; row?: Record<string, unknown> }[] }).results;
  };
  const pull = async (cookie: string) => {
    const res = await h.app.inject({ url: '/api/sync/pull?cursor=0', headers: { cookie } });
    return (
      res.json() as {
        changes: { table: string; id: string; row: Record<string, unknown> | null }[];
      }
    ).changes;
  };
  const anchor = (over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    edition_id: edition,
    section_id: v16.section_id,
    start_passage_id: v16.id,
    start_offset: 4,
    end_passage_id: v16.id,
    end_offset: 7,
    exact: 'God',
    prefix: 'For ',
    suffix: ' so loved the world.',
    start_text_version: v16.text_version,
    end_text_version: v16.text_version,
    label: 'John 3:16, tb',
    ...over,
  });
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  it('stores a highlight with its anchor and tag, and another device pulls them', async () => {
    const a = anchor();
    const style = {
      id: randomUUID(),
      name: 'Promise',
      color: '#f5d76e',
      updated_at: at(5),
    };
    const highlight = {
      id: randomUUID(),
      anchor_id: a.id,
      style_id: style.id,
      comment: 'Note this',
      updated_at: at(5),
    };
    const tag = { id: randomUUID(), name: 'Love', updated_at: at(5) };
    const tagging = { id: randomUUID(), tag_id: tag.id, highlight_id: highlight.id };
    const results = await push(
      owner,
      { table: 'study.anchor', op: 'insert', row: a },
      { table: 'study.highlight_style', op: 'upsert', row: style },
      { table: 'study.highlight', op: 'upsert', row: highlight },
      { table: 'study.tag', op: 'upsert', row: tag },
      { table: 'study.tagging', op: 'insert', row: tagging },
    );
    expect(results.map((r) => r.status)).toEqual(Array(5).fill('applied'));

    // A retried push (the reply was lost) changes nothing and is still fine.
    expect(await push(owner, { table: 'study.anchor', op: 'insert', row: a })).toEqual([
      { status: 'applied' },
    ]);

    const changes = await pull(owner);
    const tables = new Set(changes.map((c) => c.table));
    for (const t of ['study.anchor', 'study.highlight', 'study.highlight_style', 'study.tag'])
      expect(tables).toContain(t);
    const row = changes.find((c) => c.id === a.id)?.row;
    expect(row).toMatchObject({ exact: 'God', label: 'John 3:16, tb', status: 'ok' });
    expect(changes.find((c) => c.id === tagging.id)?.row).toMatchObject({
      highlight_id: highlight.id,
    });

    // Removing the tag from the highlight reaches other devices as a removal.
    await push(owner, { table: 'study.tagging', op: 'delete', row: tagging });
    expect((await pull(owner)).find((c) => c.id === tagging.id)?.row).toBeNull();

    // Nothing of this is visible to another account.
    expect((await pull(member)).filter((c) => c.table.startsWith('study.'))).toEqual([]);
  });

  it('refuses an anchor whose text does not match the source', async () => {
    const results = await push(owner, {
      table: 'study.anchor',
      op: 'insert',
      row: anchor({ exact: 'Dog' }),
    });
    expect(results[0]?.status).toBe('rejected');
  });

  it('accepts an anchor across two verses', async () => {
    const results = await push(owner, {
      table: 'study.anchor',
      op: 'insert',
      row: anchor({
        end_passage_id: v17.id,
        end_offset: 7,
        exact: 'God so loved the world.\nFor God',
        suffix: ' sent not.',
      }),
    });
    expect(results[0]?.status).toBe('applied');
  });

  it("refuses an anchor in another account's private edition", async () => {
    const { rows } = await h.admin.query<Passage>(
      `select id, section_id, text, text_version from library.passage
        where edition_id = $1 order by seq limit 1`,
      [privateEdition],
    );
    const p = rows[0] as Passage;
    const results = await push(member, {
      table: 'study.anchor',
      op: 'insert',
      row: anchor({
        edition_id: privateEdition,
        section_id: p.section_id,
        start_passage_id: p.id,
        end_passage_id: p.id,
        start_text_version: p.text_version,
        end_text_version: p.text_version,
      }),
    });
    expect(results[0]?.status).toBe('rejected');
  });

  it('keeps the newer change to a bookmark and returns it to the older device', async () => {
    const a = anchor({ start_offset: 0, end_offset: 0, exact: '', prefix: '' });
    const id = randomUUID();
    const bookmark = (title: string, minutes: number) => ({
      table: 'study.bookmark',
      op: 'upsert',
      row: { id, anchor_id: a.id, title, updated_at: at(minutes) },
    });
    await push(owner, { table: 'study.anchor', op: 'insert', row: a }, bookmark('Newer', 1));
    const [result] = await push(owner, bookmark('Older', 10));
    expect(result).toMatchObject({ status: 'stale', row: { title: 'Newer' } });

    // A deletion is a change like any other, and travels as a row with deleted_at.
    await push(owner, {
      table: 'study.bookmark',
      op: 'upsert',
      row: { id, anchor_id: a.id, title: 'Newer', updated_at: at(0), deleted_at: at(0) },
    });
    const row = (await pull(owner)).find((c) => c.id === id)?.row;
    expect(row?.deleted_at).not.toBeNull();
  });

  it('keeps the latest reading position per edition', async () => {
    const position = (passage: Passage, minutes: number) => ({
      table: 'study.reading_position',
      op: 'upsert',
      row: {
        edition_id: edition,
        section_id: passage.section_id,
        passage_id: passage.id,
        updated_at: at(minutes),
      },
    });
    await push(owner, position(v17, 1));
    const [older] = await push(owner, position(v16, 5));
    expect(older).toMatchObject({ status: 'stale', row: { passage_id: v17.id } });
    const changes = await pull(owner);
    expect(changes.find((c) => c.table === 'study.reading_position')?.row).toMatchObject({
      passage_id: v17.id,
      section_id: v17.section_id,
    });
  });

  it('syncs a sermon series and the sermons in it, and keeps it private', async () => {
    const doc = randomUUID();
    const docPush = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie: owner },
      payload: {
        mutations: [
          {
            table: 'writing.document',
            op: 'upsert',
            row: {
              id: doc,
              kind: 'sermon',
              title: 'The Word made flesh',
              status: 'drafting',
              meta_updated_at: new Date().toISOString(),
            },
          },
        ],
      },
    });
    expect(docPush.statusCode).toBe(200);
    const series = {
      id: randomUUID(),
      title: 'John: Signs and Glory',
      description: null,
      kind: 'sermon_series',
      status: 'drafting',
      updated_at: new Date().toISOString(),
      deleted_at: null,
    };
    const item = {
      id: randomUUID(),
      project_id: series.id,
      document_id: doc,
      sort_key: '0001',
      updated_at: new Date().toISOString(),
      deleted_at: null,
    };
    expect(
      await push(
        owner,
        { table: 'writing.project', op: 'upsert', row: series },
        { table: 'writing.project_item', op: 'upsert', row: item },
      ),
    ).toEqual([{ status: 'applied' }, { status: 'applied' }]);

    const changes = await pull(owner);
    expect(changes.find((c) => c.id === series.id)?.row).toMatchObject({
      title: 'John: Signs and Glory',
      kind: 'sermon_series',
    });
    expect(changes.find((c) => c.id === item.id)?.row).toMatchObject({
      project_id: series.id,
      document_id: doc,
    });

    // An older rename loses and gets the server's row back.
    const [stale] = await push(owner, {
      table: 'writing.project',
      op: 'upsert',
      row: { ...series, title: 'Old name', updated_at: '2020-01-01T00:00:00Z' },
    });
    expect(stale).toMatchObject({ status: 'stale', row: { title: 'John: Signs and Glory' } });

    // Another account can neither see the series nor put a document into it.
    expect((await pull(member)).some((c) => c.id === series.id || c.id === item.id)).toBe(false);
    const [refused] = await push(member, {
      table: 'writing.project_item',
      op: 'upsert',
      row: { ...item, id: randomUUID() },
    });
    expect(refused?.status).toBe('rejected');

    // Taking a sermon out of the series is a mark that reaches other devices.
    expect(
      await push(owner, {
        table: 'writing.project_item',
        op: 'upsert',
        row: {
          ...item,
          deleted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      }),
    ).toEqual([{ status: 'applied' }]);
    const { rows } = await h.admin.query(
      'select deleted_at from writing.project_item where id = $1',
      [item.id],
    );
    expect(rows[0].deleted_at).not.toBeNull();
  });

  it('stores citations of a library passage and of a source outside the library', async () => {
    const a = anchor();
    const source = {
      id: randomUUID(),
      kind: 'book',
      title: 'The Cross of Christ',
      author: 'John Stott',
      publisher: 'IVP',
      issued: '1986',
      updated_at: at(5),
    };
    const quote = {
      id: randomUUID(),
      anchor_id: a.id,
      kind: 'quotation',
      // A typed copy is ignored: a library quotation keeps the anchored text.
      quoted_text: 'Dog',
      updated_at: at(5),
    };
    const outside = {
      id: randomUUID(),
      source_id: source.id,
      kind: 'quotation',
      quoted_text: 'The cross is the blazing fire.',
      locator: 'p. 34',
      updated_at: at(5),
    };
    const results = await push(
      owner,
      { table: 'study.anchor', op: 'insert', row: a },
      { table: 'writing.source', op: 'upsert', row: source },
      { table: 'writing.citation', op: 'upsert', row: quote },
      { table: 'writing.citation', op: 'upsert', row: outside },
    );
    expect(results.map((r) => r.status)).toEqual(Array(4).fill('applied'));
    const changes = await pull(owner);
    expect(changes.find((c) => c.id === quote.id)?.row).toMatchObject({
      quoted_text: 'God',
      verification: 'unverified',
    });
    expect(changes.find((c) => c.id === outside.id)?.row).toMatchObject({ locator: 'p. 34' });
    expect(changes.find((c) => c.id === source.id)?.row).toMatchObject({
      title: 'The Cross of Christ',
    });

    // The locator can change; what the citation points at cannot.
    const [moved] = await push(owner, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...outside, source_id: null, anchor_id: a.id, updated_at: at(1) },
    });
    expect(moved?.status).toBe('stale');
    const [edited] = await push(owner, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...outside, locator: 'pp. 34–35', updated_at: at(1) },
    });
    expect(edited?.status).toBe('applied');

    // A citation must point at exactly one thing, and a quotation keeps its words.
    const [both] = await push(owner, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...outside, id: randomUUID(), anchor_id: a.id },
    });
    expect(both?.status).toBe('rejected');

    // Another account sees none of it and cannot cite this account's source.
    expect((await pull(member)).some((c) => c.id === source.id || c.id === quote.id)).toBe(false);
    const [refused] = await push(member, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...outside, id: randomUUID() },
    });
    expect(refused?.status).toBe('rejected');
  });

  it('records checks on the server and asks again when the source text changes', async () => {
    const a = anchor({
      start_offset: 0,
      end_offset: 3,
      exact: 'For',
      prefix: '',
      suffix: ' God so loved the world.',
    });
    const cite = { id: randomUUID(), anchor_id: a.id, kind: 'reference', updated_at: at(10) };
    const source = { id: randomUUID(), kind: 'book', title: 'A Book', updated_at: at(10) };
    const outside = {
      id: randomUUID(),
      source_id: source.id,
      kind: 'quotation',
      quoted_text: 'Words',
      locator: 'p. 1',
      updated_at: at(10),
    };
    await push(
      owner,
      { table: 'study.anchor', op: 'insert', row: a },
      { table: 'writing.citation', op: 'upsert', row: cite },
      { table: 'writing.source', op: 'upsert', row: source },
      { table: 'writing.citation', op: 'upsert', row: outside },
    );
    const state = async (id: string) =>
      (
        await h.admin.query(
          'select verification, verified_at, verified_against_hash from writing.citation where id = $1',
          [id],
        )
      ).rows[0];

    // Marked checked: the server records when, and the hash of the text it checked.
    await push(
      owner,
      {
        table: 'writing.citation',
        op: 'upsert',
        row: { ...cite, verification: 'verified', updated_at: at(9) },
      },
      {
        table: 'writing.citation',
        op: 'upsert',
        row: { ...outside, verification: 'verified', updated_at: at(9) },
      },
    );
    expect(await state(cite.id)).toMatchObject({ verification: 'verified' });
    expect((await state(cite.id)).verified_against_hash).not.toBeNull();
    expect(await state(outside.id)).toMatchObject({ verification: 'verified' });

    // The source citation's place changes: it needs checking again.
    await push(owner, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...outside, locator: 'p. 2', verification: 'verified', updated_at: at(8) },
    });
    // (a device that still thinks it is verified sends verified: the server checks the new place)
    expect(await state(outside.id)).toMatchObject({ verification: 'verified' });
    await push(owner, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...outside, locator: 'p. 3', verification: 'needs_verification', updated_at: at(7) },
    });
    expect(await state(outside.id)).toMatchObject({ verification: 'needs_verification' });

    // The library text changes under the citation: back to needs_verification, and devices hear of it.
    await h.admin.query(
      "update library.passage set text = replace(text, 'For God so', 'Yea God so') where id = $1",
      [v16.id],
    );
    expect(await state(cite.id)).toMatchObject({ verification: 'needs_verification' });
    expect((await pull(owner)).find((c) => c.id === cite.id)?.row).toMatchObject({
      verification: 'needs_verification',
    });
    // Words that are no longer the source's cannot be marked checked.
    await push(owner, {
      table: 'writing.citation',
      op: 'upsert',
      row: { ...cite, verification: 'verified', updated_at: new Date().toISOString() },
    });
    expect(await state(cite.id)).toMatchObject({ verification: 'needs_verification' });
    await h.admin.query(
      "update library.passage set text = replace(text, 'Yea God so', 'For God so') where id = $1",
      [v16.id],
    );
  });

  it('syncs a project outline: sections, nesting and research entries', async () => {
    const now = () => new Date().toISOString();
    const book = {
      id: randomUUID(),
      title: 'A Book',
      kind: 'book',
      status: 'drafting',
      updated_at: now(),
    };
    const other = {
      id: randomUUID(),
      title: 'Other',
      kind: 'study',
      status: 'idea',
      updated_at: now(),
    };
    const part = {
      id: randomUUID(),
      project_id: book.id,
      label: 'Part One',
      sort_key: '0001',
      updated_at: now(),
    };
    const a = anchor();
    const bookmark = { id: randomUUID(), anchor_id: a.id, title: 'A verse', updated_at: now() };
    const research = {
      id: randomUUID(),
      project_id: book.id,
      role: 'research',
      bookmark_id: bookmark.id,
      sort_key: '0001',
      updated_at: now(),
    };
    const shelf = {
      id: randomUUID(),
      project_id: book.id,
      role: 'reference',
      edition_id: edition,
      sort_key: '0002',
      updated_at: now(),
    };
    const results = await push(
      owner,
      { table: 'writing.project', op: 'upsert', row: book },
      { table: 'writing.project', op: 'upsert', row: other },
      { table: 'writing.project_item', op: 'upsert', row: part },
      { table: 'study.anchor', op: 'insert', row: a },
      { table: 'study.bookmark', op: 'upsert', row: bookmark },
      { table: 'writing.project_item', op: 'upsert', row: research },
      { table: 'writing.project_item', op: 'upsert', row: shelf },
    );
    expect(results.map((r) => r.status)).toEqual(Array(7).fill('applied'));

    // A section moves under another; its target never changes.
    const chapter = {
      id: randomUUID(),
      project_id: book.id,
      label: 'Chapter 1',
      sort_key: '0002',
      updated_at: now(),
    };
    expect(
      await push(owner, { table: 'writing.project_item', op: 'upsert', row: chapter }),
    ).toEqual([{ status: 'applied' }]);
    const [nested] = await push(owner, {
      table: 'writing.project_item',
      op: 'upsert',
      row: { ...chapter, parent_item_id: part.id, sort_key: '0001', updated_at: now() },
    });
    expect(nested?.status).toBe('applied');
    expect((await pull(owner)).find((c) => c.id === chapter.id)?.row).toMatchObject({
      parent_item_id: part.id,
      label: 'Chapter 1',
    });
    const [retarget] = await push(owner, {
      table: 'writing.project_item',
      op: 'upsert',
      row: { ...research, bookmark_id: null, edition_id: edition, updated_at: now() },
    });
    expect(retarget?.status).toBe('stale');

    // A parent must be in the same project; a section needs a label; an entry points at one thing.
    const refused = await push(
      owner,
      {
        table: 'writing.project_item',
        op: 'upsert',
        row: { ...chapter, id: randomUUID(), project_id: other.id, parent_item_id: part.id },
      },
      {
        table: 'writing.project_item',
        op: 'upsert',
        row: { ...part, id: randomUUID(), label: ' ' },
      },
      {
        table: 'writing.project_item',
        op: 'upsert',
        row: { ...research, id: randomUUID(), edition_id: edition },
      },
    );
    expect(refused.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);

    // Another account cannot add its own entries to this outline.
    const [foreign] = await push(member, {
      table: 'writing.project_item',
      op: 'upsert',
      row: { ...part, id: randomUUID() },
    });
    expect(foreign?.status).toBe('rejected');
  });
});
