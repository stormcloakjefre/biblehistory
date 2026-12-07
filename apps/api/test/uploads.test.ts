/**
 * Personal uploads: a private shelf with declared rights and a quota.
 */
import { randomUUID } from 'node:crypto';
import { makePdf } from '@rlw/importers/test-pdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingesting } from '../src/uploads.ts';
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
