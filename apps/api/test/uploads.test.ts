/**
 * Personal uploads: a private shelf with declared rights and a quota.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql, withUser } from '@rlw/db';
import { makePdf } from '@rlw/importers/test-pdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { finishOcr, ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

describe.skipIf(!integrationEnabled)('personal uploads (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;

  beforeAll(async () => {
    h = await startHarness();
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
  });
  afterAll(() => h?.close());

  const upload = async (
    cookie: string,
    filename: string,
    body: string | Buffer,
    query: Record<string, string> = { rights: 'personal_copy' },
  ) => {
    const qs = new URLSearchParams({ filename, ...query });
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${qs}`,
      headers: { cookie, 'content-type': 'application/octet-stream' },
      payload: typeof body === 'string' ? Buffer.from(body) : body,
    });
    if (res.statusCode === 202) await ingesting.get(res.json().id);
    return res;
  };
  const shelf = async (cookie: string) =>
    (await h.app.inject({ url: '/api/uploads', headers: { cookie } })).json() as {
      uploads: Record<string, unknown>[];
      used: number;
      quota: number;
    };

  it('reads an uploaded file into a private edition that opens in the reader', async () => {
    const html = `<html><head><title>Sermons on Romans</title></head><body>
      <h2>Sermon 1</h2><p>Paul, a <em>servant</em> of Christ Jesus.</p><p>Called to be an apostle.</p>
      <h2>Sermon 2</h2><p>For I am not ashamed of the gospel.</p><p>It is the power of God.</p>
      <h2>Sermon 3</h2><p>The righteous shall live by faith.</p></body></html>`;
    const res = await upload(owner, 'romans.html', html, {
      rights: 'personal_copy',
      author: 'A. Preacher',
      kind: 'commentary',
    });
    expect(res.statusCode).toBe(202);
    const id = res.json().id as string;

    const mine = await shelf(owner);
    expect(mine.uploads[0]).toMatchObject({
      id,
      title: 'Sermons on Romans',
      author: 'A. Preacher',
      kind: 'commentary',
      status: 'ready',
      format: 'html',
      license_status: 'personal_copy',
      passages: 8,
    });
    expect(mine.used).toBe(Buffer.byteLength(html));
    expect(mine.quota).toBe(2147483648);

    const eds = (
      await h.app.inject({ url: '/api/library/editions', headers: { cookie: owner } })
    ).json().editions as Record<string, unknown>[];
    expect(eds.find((e) => e.id === id)).toMatchObject({ uploaded: true, private: true });
    const sections = (
      await h.app.inject({
        url: `/api/library/editions/${id}/sections`,
        headers: { cookie: owner },
      })
    ).json().sections as { id: string; title: string }[];
    expect(sections.map((s) => s.title)).toEqual(['Sermon 1', 'Sermon 2', 'Sermon 3']);

    // Nobody else sees it, its file, or can change it.
    const theirs = (
      await h.app.inject({ url: '/api/library/editions', headers: { cookie: member } })
    ).json().editions as { id: string }[];
    expect(theirs.some((e) => e.id === id)).toBe(false);
    expect((await shelf(member)).uploads).toEqual([]);
    for (const req of [
      { method: 'GET' as const, url: `/api/uploads/${id}/original` },
      { method: 'DELETE' as const, url: `/api/uploads/${id}` },
      { method: 'PATCH' as const, url: `/api/uploads/${id}`, payload: { title: 'Mine now' } },
    ])
      expect((await h.app.inject({ ...req, headers: { cookie: member } })).statusCode).toBe(404);

    const file = await h.app.inject({
      url: `/api/uploads/${id}/original`,
      headers: { cookie: owner },
    });
    expect(file.body).toBe(html);
    expect(file.headers['content-disposition']).toContain('romans.html');

    // The same file twice is the same upload.
    const again = await upload(owner, 'copy.html', html);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: 'already_uploaded', id });

    const patch = await h.app.inject({
      method: 'PATCH',
      url: `/api/uploads/${id}`,
      headers: { cookie: owner },
      payload: { title: 'Romans, Volume 1', exclude_from_ai: true },
    });
    expect(patch.statusCode).toBe(200);
    expect((await shelf(owner)).uploads[0]).toMatchObject({
      title: 'Romans, Volume 1',
      exclude_from_ai: true,
    });
  });

  it('keeps where the lines of a PDF sit, for the page view', async () => {
    const pdf = makePdf([
      {
        lines: [
          { text: 'The first line of a paragraph that runs on', y: 120 },
          { text: 'to a second line.', y: 134 },
        ],
      },
      { lines: [{ text: 'A paragraph on the second page.', y: 100 }] },
      { lines: [{ text: 'And one on the third.', y: 100 }] },
    ]);
    const res = await upload(owner, 'lines.pdf', Buffer.from(pdf));
    expect(res.statusCode).toBe(202);
    const id = res.json().id as string;
    const [section] = (
      await h.app.inject({
        url: `/api/library/editions/${id}/sections`,
        headers: { cookie: owner },
      })
    ).json().sections as { id: string }[];
    const got = (
      await h.app.inject({
        url: `/api/library/editions/${id}/sections/${section?.id}/passages`,
        headers: { cookie: owner },
      })
    ).json();
    expect(got.page_sizes).toMatchObject({ 0: [612, 792] });
    expect(
      got.passages[0].geometry.map((g: { start: number; end: number }) => [g.start, g.end]),
    ).toEqual([
      [0, 42],
      [43, 60],
    ]);
    expect(got.passages[0].geometry[0]).toMatchObject({
      page_index: 0,
      bbox: [72, expect.any(Number), expect.any(Number), expect.any(Number)],
    });
    // The file itself, for drawing the pages.
    const file = await h.app.inject({
      url: `/api/uploads/${id}/original`,
      headers: { cookie: owner },
    });
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('queues a scan for text recognition, and reads what the worker found', async () => {
    const blank = makePdf([{ lines: [] }, { lines: [] }]);
    const res = await upload(owner, 'scan.pdf', Buffer.from(blank));
    expect(res.statusCode).toBe(202);
    const id = res.json().id as string;
    const waiting = (await shelf(owner)).uploads.find((u) => u.id === id);
    expect(waiting).toMatchObject({
      status: 'ingesting',
      format: 'pdf_scanned',
      ocr: { status: 'queued' },
    });
    // Not "stalled": listing the shelf again does not try to read it in the API.
    await shelf(owner);
    expect(ingesting.has(id)).toBe(false);

    // The worker claims it (as the app role, through the claim function)…
    const claim = await sql<{ edition_id: string; owner_user_id: string; storage_key: string }>`
      select * from library.claim_ocr_job('test-worker')`.execute(h.db);
    expect(claim.rows[0]).toMatchObject({ edition_id: id, owner_user_id: h.ownerId });
    expect((await sql`select * from library.claim_ocr_job('another')`.execute(h.db)).rows).toEqual(
      [],
    );
    // …and leaves what it read, as the worker does (workers/ingest/ingest/worker.py).
    const result = {
      engine: 'tesseract 5.3.4',
      language: 'eng',
      pages: [
        {
          width: 420,
          height: 595,
          label: 'iv',
          confidence: 0.95,
          lines: [
            { text: 'On Grace', x: 40, y: 80, right: 140, size: 20, conf: 0.97 },
            {
              text: 'Grace is the free and unmerited favour',
              x: 40,
              y: 120,
              right: 330,
              size: 12,
              conf: 0.96,
              stops: [
                [0, 40],
                [6, 85],
              ],
            },
            { text: 'of Cod toward sinners.', x: 40, y: 136, right: 200, size: 12, conf: 0.5 },
          ],
        },
        { width: 420, height: 595, confidence: null, lines: [] },
      ],
    };
    const data = Buffer.from(JSON.stringify(result));
    const hash = createHash('sha256').update(data).digest();
    const key = `sha256/${hash.toString('hex').slice(0, 2)}/x/${hash.toString('hex')}`;
    await mkdir(join(h.storageDir, key, '..'), { recursive: true });
    await writeFile(join(h.storageDir, key), data);
    await h.admin.query(
      `insert into library.source_file (edition_id, role, sha256, storage_key, media_type, byte_size)
       values ($1, 'ocr_output', $2, $3, 'application/json', $4)`,
      [id, hash, key, data.length],
    );
    await h.admin.query(
      "update library.ingestion_run set status = 'ocr_done' where edition_id = $1 and status = 'running'",
      [id],
    );

    expect(await finishOcr(h.db, h.storageDir, console)).toBe(1);
    const ready = (await shelf(owner)).uploads.find((u) => u.id === id);
    expect(ready).toMatchObject({ status: 'ready', passages: 2 });
    const { rows } = await h.admin.query(
      `select text, kind, text_status, ocr_confidence, geometry from library.passage
        where edition_id = $1 order by seq`,
      [id],
    );
    expect(rows.map((r) => [r.kind, r.text, r.text_status])).toEqual([
      ['heading', 'On Grace', 'ocr_unreviewed'],
      [
        'paragraph',
        'Grace is the free and unmerited favour of Cod toward sinners.',
        'ocr_unreviewed',
      ],
    ]);
    // Weighted by length: the doubtful second line pulls the paragraph down.
    expect(rows[1].ocr_confidence).toBeLessThan(0.9);
    expect(rows[1].geometry[0].stops).toEqual([
      [0, 40],
      [6, 85],
    ]);
    const page = (
      await h.admin.query(
        'select page_label, text_origin, ocr_engine, ocr_mean_confidence from library.page where edition_id = $1 order by page_index',
        [id],
      )
    ).rows;
    expect(page[0]).toMatchObject({
      page_label: 'iv',
      text_origin: 'ocr',
      ocr_engine: 'tesseract 5.3.4',
    });
    expect(page[0].ocr_mean_confidence).toBeCloseTo(0.95);
    // The reader gets the status and confidence with the text.
    const [section] = (
      await h.app.inject({
        url: `/api/library/editions/${id}/sections`,
        headers: { cookie: owner },
      })
    ).json().sections as { id: string }[];
    const passages = (
      await h.app.inject({
        url: `/api/library/editions/${id}/sections/${section?.id}/passages`,
        headers: { cookie: owner },
      })
    ).json().passages;
    expect(passages[1]).toMatchObject({ text_status: 'ocr_unreviewed' });
    expect(passages[1].ocr_confidence).toBeLessThan(0.9);
    // Nothing more to finish.
    expect(await finishOcr(h.db, h.storageDir, console)).toBe(0);

    // Read again (3.4): back to the worker, and readable meanwhile.
    const again = await h.app.inject({
      method: 'POST',
      url: `/api/uploads/${id}/reread`,
      headers: { cookie: owner },
    });
    expect(again.json()).toEqual({ id, status: 'queued' });
    expect((await shelf(owner)).uploads.find((u) => u.id === id)).toMatchObject({
      status: 'ready',
      rereading: 'queued',
    });
    const busy = await h.app.inject({
      method: 'POST',
      url: `/api/uploads/${id}/reread`,
      headers: { cookie: owner },
    });
    expect(busy.statusCode).toBe(409);
    const reclaim = await sql<{ edition_id: string }>`
      select * from library.claim_ocr_job('test-worker')`.execute(h.db);
    expect(reclaim.rows[0]?.edition_id).toBe(id);
    // The worker's result goes through the same merge as any book read again.
    await h.admin.query(
      "update library.ingestion_run set status = 'ocr_done' where edition_id = $1 and status = 'running'",
      [id],
    );
    expect(await finishOcr(h.db, h.storageDir, console)).toBe(1);
    const reread = (await shelf(owner)).uploads.find((u) => u.id === id);
    expect(reread).toMatchObject({ status: 'ready', rereading: null, passages: 2 });
    expect(reread?.quality).toMatchObject({
      last_read: { metrics: { reread: true, kept: 2, changed: 0, added: 0, removed: 0 } },
    });
  });

  it('records a scan the worker could not read', async () => {
    const res = await upload(
      owner,
      'scan2.pdf',
      Buffer.from(makePdf([{ lines: [] }, { lines: [{ text: 'x', y: 700 }] }])),
    );
    const id = res.json().id as string;
    await sql`select * from library.claim_ocr_job('w')`.execute(h.db);
    // As the worker does on failure, acting as the owner.
    await withUser(h.db, h.ownerId, async (tx) => {
      await sql`update library.ingestion_run set status = 'failed', log = 'This PDF needs a password to open, so it cannot be imported.' where edition_id = ${id}`.execute(
        tx,
      );
      await sql`update library.edition set status = 'failed' where id = ${id}`.execute(tx);
    });
    expect((await shelf(owner)).uploads.find((u) => u.id === id)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('password'),
    });
  });

  it('needs the rights stated, and refuses files it cannot read', async () => {
    expect(
      (await upload(owner, 'a.txt', 'Some text.', { rights: 'public_domain' })).statusCode,
    ).toBe(400);
    expect(
      (
        await upload(owner, 'b.txt', 'Some text.', {
          rights: 'open_license',
          license_name: 'CC BY 4.0',
        })
      ).statusCode,
    ).toBe(400);
    const pd = await upload(owner, 'c.txt', 'An old text.\n\nIn two paragraphs.', {
      rights: 'public_domain',
      basis: 'Published in 1850.',
    });
    expect(pd.statusCode).toBe(202);
    const word = await upload(owner, 'sermon.docx', Buffer.from('PK\u0003\u0004 not an epub'));
    expect(word.statusCode).toBe(415);
    expect(word.json().message).toContain('Writing');

    // A scanned PDF (no text layer) is taken, then fails with a reason.
    const scan = await upload(owner, 'scan.pdf', '%PDF-1.4\nnot really a pdf');
    expect(scan.statusCode).toBe(202);
    const failed = (await shelf(owner)).uploads.find((u) => u.id === scan.json().id);
    expect(failed).toMatchObject({ status: 'failed' });
    expect(String(failed?.error)).toMatch(/PDF/);
  });

  it('keeps to the storage quota', async () => {
    await h.admin.query('update core.app_user set storage_quota_bytes = 2000 where id = $1', [
      h.memberId,
    ]);
    expect((await upload(member, 'one.txt', 'x'.repeat(1500))).statusCode).toBe(202);
    const over = await upload(member, 'two.txt', 'y'.repeat(1500));
    expect(over.statusCode).toBe(413);
    expect(over.json()).toMatchObject({ error: 'quota_exceeded', used: 1500, quota: 2000 });
  });

  it('cannot be used to change the shared library', async () => {
    const { rows } = await h.admin.query<{ id: string }>(
      `insert into library.work (title, kind) values ('Shared', 'other') returning id`,
    );
    const ed = await h.admin.query<{ id: string }>(
      `insert into library.edition (work_id, title, language, license_status, rights_basis,
                                    rights_reviewed_at, format, status)
       values ($1, 'Shared text', 'en', 'public_domain', 'PD', now(), 'text', 'ready') returning id`,
      [rows[0]?.id],
    );
    const shared = ed.rows[0]?.id as string;
    for (const req of [
      { method: 'PATCH' as const, url: `/api/uploads/${shared}`, payload: { title: 'Changed' } },
      { method: 'DELETE' as const, url: `/api/uploads/${shared}` },
    ])
      expect((await h.app.inject({ ...req, headers: { cookie: owner } })).statusCode).toBe(404);
    const { rows: after } = await h.admin.query('select title from library.edition where id = $1', [
      shared,
    ]);
    expect(after[0].title).toBe('Shared text');
  });

  it('deletes an upload with your highlights on it', async () => {
    const res = await upload(owner, 'del.txt', 'Grace and peace to you.\n\nFrom God our Father.');
    const id = res.json().id as string;
    const { rows } = await h.admin.query<{ id: string; section_id: string; text_version: number }>(
      'select id, section_id, text_version from library.passage where edition_id = $1 order by seq',
      [id],
    );
    const p = rows[0] as { id: string; section_id: string; text_version: number };
    const anchor = randomUUID();
    const push = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie: owner },
      payload: {
        mutations: [
          {
            table: 'study.anchor',
            op: 'insert',
            row: {
              id: anchor,
              edition_id: id,
              section_id: p.section_id,
              start_passage_id: p.id,
              start_offset: 0,
              end_passage_id: p.id,
              end_offset: 5,
              exact: 'Grace',
              suffix: ' and peace',
              start_text_version: p.text_version,
              end_text_version: p.text_version,
            },
          },
          {
            table: 'study.highlight',
            op: 'upsert',
            row: { id: randomUUID(), anchor_id: anchor, updated_at: new Date().toISOString() },
          },
        ],
      },
    });
    expect(push.json().results).toEqual([{ status: 'applied' }, { status: 'applied' }]);
    const del = await h.app.inject({
      method: 'DELETE',
      url: `/api/uploads/${id}`,
      headers: { cookie: owner },
    });
    expect(del.statusCode).toBe(200);
    const left = await h.admin.query(
      `select (select count(*) from library.edition where id = $1)::int as e,
              (select count(*) from study.anchor where edition_id = $1)::int as a`,
      [id],
    );
    expect(left.rows[0]).toEqual({ e: 0, a: 0 });
  });
});
