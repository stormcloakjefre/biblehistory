/** Correcting the text of an uploaded book, and marks that follow it (3.3). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

describe.skipIf(!integrationEnabled)('correcting text (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;

  beforeAll(async () => {
    h = await startHarness();
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
  });
  afterAll(() => h?.close());

  const TEXT = 'Grace is tlie free favour of Cod toward sinners.';

  async function book() {
    const qs = new URLSearchParams({ filename: 'grace.txt', rights: 'personal_copy' });
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${qs}`,
      headers: { cookie: owner, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(`${TEXT}\n\nAmen.`),
    });
    await ingesting.get(res.json().id);
    const id = res.json().id as string;
    const { rows } = await h.admin.query<{ id: string; section_id: string }>(
      'select id, section_id from library.passage where edition_id = $1 order by seq',
      [id],
    );
    return { id, passage: rows[0] as { id: string; section_id: string } };
  }

  const mark = (edition: string, p: { id: string; section_id: string }, word: string) => {
    const start = TEXT.indexOf(word);
    return {
      table: 'study.anchor',
      op: 'insert',
      row: {
        id: randomUUID(),
        edition_id: edition,
        section_id: p.section_id,
        start_passage_id: p.id,
        start_offset: start,
        end_passage_id: p.id,
        end_offset: start + word.length,
        exact: word,
        prefix: TEXT.slice(Math.max(0, start - 32), start),
        suffix: TEXT.slice(start + word.length, start + word.length + 32),
        start_text_version: 1,
        end_text_version: 1,
      },
    };
  };

  const correct = (cookie: string, pid: string, body: object) =>
    h.app.inject({
      method: 'POST',
      url: `/api/library/passages/${pid}/text`,
      headers: { cookie },
      payload: body,
    });

  it('keeps the old wording, moves marks with the text, and asks about changed words', async () => {
    const { id, passage } = await book();
    const favour = mark(id, passage, 'favour');
    const cod = mark(id, passage, 'of Cod');
    const push = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie: owner },
      payload: { mutations: [favour, cod] },
    });
    expect(push.json().results).toEqual([{ status: 'applied' }, { status: 'applied' }]);

    // Only the owner may correct it.
    const other = await correct(member, passage.id, { text: 'x', text_version: 1 });
    expect([403, 404]).toContain(other.statusCode);

    const fixed = 'Grace is the free favour of God toward sinners.';
    const res = await correct(owner, passage.id, { text: fixed, text_version: 1 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      passage: { text: fixed, text_version: 2, text_status: 'user_corrected' },
      moved: 1,
      needs_review: 1,
    });

    const anchors = await h.admin.query(
      'select id, start_offset, end_offset, status, start_text_version from study.anchor where edition_id = $1',
      [id],
    );
    const a = (aid: string) => anchors.rows.find((r) => r.id === aid);
    expect(a(favour.row.id)).toMatchObject({
      start_offset: fixed.indexOf('favour'),
      status: 'reanchored',
      start_text_version: 2,
    });
    expect(a(cod.row.id)).toMatchObject({ status: 'needs_review', start_text_version: 1 });

    // A correction made against the old wording is refused.
    expect((await correct(owner, passage.id, { text: TEXT, text_version: 1 })).statusCode).toBe(
      409,
    );

    // The earlier wording is kept.
    const revs = await h.app.inject({
      url: `/api/library/passages/${passage.id}/revisions`,
      headers: { cookie: owner },
    });
    expect(revs.json().revisions).toMatchObject([
      { text_version: 1, text: TEXT, reason: 'user_correction' },
    ]);

    // Keeping the changed mark on the corrected words.
    const accept = await h.app.inject({
      method: 'POST',
      url: `/api/study/anchors/${cod.row.id}/accept`,
      headers: { cookie: owner },
    });
    expect(accept.json()).toEqual({ exact: 'of God' });
    const after = await h.admin.query('select exact, status from study.anchor where id = $1', [
      cod.row.id,
    ]);
    expect(after.rows[0]).toEqual({ exact: 'of God', status: 'ok' });
    // Someone else's mark cannot be accepted.
    const theirs = await h.app.inject({
      method: 'POST',
      url: `/api/study/anchors/${favour.row.id}/accept`,
      headers: { cookie: member },
    });
    expect(theirs.statusCode).toBe(404);

    // Checked against the page without a change: verified, same version.
    const ok = await correct(owner, passage.id, { text: fixed, text_version: 2, checked: true });
    expect(ok.json().passage).toMatchObject({ text_version: 2, text_status: 'verified' });
  });
});
