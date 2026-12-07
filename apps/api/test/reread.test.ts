/** Reading a book again, keeping passages, marks and corrections (3.4). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

describe.skipIf(!integrationEnabled)('reading a book again (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;

  beforeAll(async () => {
    h = await startHarness();
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
  });
  afterAll(() => h?.close());

  const FIRST = [
    'Grace is tlie free favour of Cod toward sinners, and it is by grace alone.',
    'A paragraph the better copy does not have, about something dropped.',
    'Amen and amen.',
  ];
  const passages = async (id: string) =>
    (
      await h.admin.query<{ id: string; text: string; text_status: string; section_id: string }>(
        'select id, text, text_status, section_id from library.passage where edition_id = $1 order by seq',
        [id],
      )
    ).rows;
  const shelf = async () =>
    (await h.app.inject({ url: '/api/uploads', headers: { cookie: owner } })).json().uploads as {
      id: string;
      quality: Record<string, unknown> | null;
      rereading: string | null;
    }[];

  it('keeps passage ids, moves marks, keeps corrections and what cannot be moved', async () => {
    const up = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${new URLSearchParams({ filename: 'grace.txt', rights: 'personal_copy' })}`,
      headers: { cookie: owner, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(FIRST.join('\n\n')),
    });
    const id = up.json().id as string;
    await ingesting.get(id);
    const before = await passages(id);
    expect(before.map((p) => p.text)).toEqual(FIRST);

    const mark = (p: (typeof before)[number], word: string) => {
      const start = p.text.indexOf(word);
      return {
        table: 'study.anchor',
        op: 'insert',
        row: {
          id: randomUUID(),
          edition_id: id,
          section_id: p.section_id,
          start_passage_id: p.id,
          start_offset: start,
          end_passage_id: p.id,
          end_offset: start + word.length,
          exact: word,
          prefix: p.text.slice(Math.max(0, start - 32), start),
          suffix: p.text.slice(start + word.length, start + word.length + 32),
          start_text_version: 1,
          end_text_version: 1,
        },
      };
    };
    const [p0, p1, p2] = before as [(typeof before)[0], (typeof before)[0], (typeof before)[0]];
    const favour = mark(p0, 'favour');
    const dropped = mark(p1, 'something dropped');
    const pushed = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie: owner },
      payload: { mutations: [favour, dropped] },
    });
    expect(pushed.json().results).toEqual([{ status: 'applied' }, { status: 'applied' }]);
    // A correction of yours, which the new reading must not undo.
    const fix = await h.app.inject({
      method: 'POST',
      url: `/api/library/passages/${p2.id}/text`,
      headers: { cookie: owner },
      payload: { text: 'Amen, and amen.', text_version: 1 },
    });
    expect(fix.statusCode).toBe(200);

    // Someone else cannot read your book again.
    const theirs = await h.app.inject({
      method: 'POST',
      url: `/api/uploads/${id}/reread`,
      headers: { cookie: member },
    });
    expect(theirs.statusCode).toBe(404);

    // A better copy: a fixed paragraph, a new one, one gone.
    const better = [
      'A preface the first copy lacked entirely, on the plan of the book.',
      'Grace is the free favour of God toward sinners, and it is by grace alone.',
      'Amen and amen.',
    ];
    const again = await h.app.inject({
      method: 'POST',
      url: `/api/uploads/${id}/reread?filename=grace-better.txt`,
      headers: { cookie: owner, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(better.join('\n\n')),
    });
    expect(again.statusCode).toBe(202);
    await ingesting.get(id);

    const after = await passages(id);
    expect(after.map((p) => p.text)).toEqual([
      better[0],
      better[1],
      FIRST[1], // kept: a mark on it could not be moved
      'Amen, and amen.', // your correction stands
    ]);
    expect(after[1]?.id).toBe(p0.id);
    expect(after[2]?.id).toBe(p1.id);
    expect(after[3]).toMatchObject({ id: p2.id, text_status: 'user_corrected' });

    const anchors = await h.admin.query(
      'select id, status, start_offset, section_id from study.anchor where edition_id = $1',
      [id],
    );
    const a = (aid: string) => anchors.rows.find((r) => r.id === aid);
    expect(a(favour.row.id)).toMatchObject({
      status: 'reanchored',
      start_offset: (better[1] as string).indexOf('favour'),
    });
    expect(a(dropped.row.id)?.status).toBe('needs_review');
    // Marks point at sections that exist.
    const sections = await h.admin.query('select id from library.section where edition_id = $1', [
      id,
    ]);
    for (const r of anchors.rows) expect(sections.rows.map((s) => s.id)).toContain(r.section_id);
    // The old wording is kept as a revision.
    const revs = await h.admin.query(
      `select reason from library.passage_revision where passage_id = $1 order by text_version`,
      [p0.id],
    );
    expect(revs.rows.map((r) => r.reason)).toEqual(['reingest']);

    // The quality view reports the reading.
    const q = (await shelf()).find((u) => u.id === id);
    expect(q?.rereading).toBeNull();
    expect(q?.quality).toMatchObject({
      corrected: 1,
      marks_need_review: 1,
      last_read: {
        metrics: {
          reread: true,
          passages: 3,
          changed: 1,
          added: 1,
          kept_old: 1,
          corrections_kept: 1,
          marks_moved: 1,
          marks_need_review: 1,
        },
      },
    });

    // Reading the stored file again changes nothing.
    const same = await h.app.inject({
      method: 'POST',
      url: `/api/uploads/${id}/reread`,
      headers: { cookie: owner },
    });
    expect(same.statusCode).toBe(202);
    await ingesting.get(id);
    expect((await passages(id)).map((p) => p.id)).toEqual(after.map((p) => p.id));
  });
});
