import { randomUUID } from 'node:crypto';
import { fromBase64, toBase64 } from '@rlw/core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  type Harness,
  integrationEnabled,
  MEMBER,
  OWNER,
  startHarness,
  urlFor,
} from './harness.ts';

/** A device's copy of a document body, shaped like Tiptap's (paragraph elements). */
function paragraphDoc(...texts: string[]) {
  const doc = new Y.Doc();
  for (const t of texts) append(doc, t);
  return doc;
}
function append(doc: Y.Doc, text: string, at?: number) {
  const body = doc.getXmlFragment('default');
  const p = new Y.XmlElement('paragraph');
  const t = new Y.XmlText();
  t.insert(0, text);
  p.insert(0, [t]);
  body.insert(at ?? body.length, [p]);
}
function textOf(doc: Y.Doc) {
  return doc
    .getXmlFragment('default')
    .toArray()
    .map((p) =>
      (p as Y.XmlElement)
        .toArray()
        .map((t) => (t as Y.XmlText).toString())
        .join(''),
    )
    .join('\n');
}

describe.skipIf(!integrationEnabled)('offline sync (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;

  beforeAll(async () => {
    h = await startHarness();
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
  });
  afterAll(() => h?.close());

  const pull = async (cookie: string, cursor = '0') => {
    const res = await h.app.inject({ url: `/api/sync/pull?cursor=${cursor}`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    return res.json() as {
      cursor: string;
      more: boolean;
      changes: { table: string; id: string; row: Record<string, unknown> | null }[];
    };
  };
  const push = async (cookie: string, ...rows: Record<string, unknown>[]) => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie },
      payload: { mutations: rows.map((row) => ({ table: 'writing.document', op: 'upsert', row })) },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { results: { status: string; row?: Record<string, unknown> }[] }).results;
  };
  const docRow = (over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    kind: 'note',
    title: 'Untitled',
    status: 'idea',
    meta_updated_at: new Date().toISOString(),
    ...over,
  });
  const bodySync = async (cookie: string, id: string, device: Y.Doc, sendAll = true) => {
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/docs/${id}/sync`,
      headers: { cookie },
      payload: {
        sv: toBase64(Y.encodeStateVector(device)),
        ...(sendAll ? { update: toBase64(Y.encodeStateAsUpdate(device)) } : {}),
      },
    });
    if (res.statusCode === 200) Y.applyUpdate(device, fromBase64(res.json().update));
    return res;
  };

  it('pushes a document created offline and pulls it on another device', async () => {
    const row = docRow({ title: 'Sermon on John 1' });
    expect(await push(owner, row)).toEqual([{ status: 'applied' }]);

    const first = await pull(owner);
    const change = first.changes.find((c) => c.id === row.id);
    expect(change?.row).toMatchObject({ title: 'Sermon on John 1', kind: 'note' });
    expect(change?.row).not.toHaveProperty('ydoc');
    expect(change?.row).not.toHaveProperty('content');

    const again = await pull(owner, first.cursor);
    expect(again.changes).toEqual([]);
    expect(BigInt(again.cursor)).toBeGreaterThanOrEqual(BigInt(first.cursor));
  });

  it('treats a retried push as harmless', async () => {
    const row = docRow({ title: 'Retry me' });
    expect(await push(owner, row)).toEqual([{ status: 'applied' }]);
    expect(await push(owner, row)).toEqual([{ status: 'applied' }]);
    const { rows } = await h.admin.query(
      'select count(*)::int as n from writing.document where id = $1',
      [row.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('keeps the newer metadata edit and returns it to the device that sent the older one', async () => {
    const row = docRow({ title: 'Newer title', meta_updated_at: '2026-06-01T10:30:00Z' });
    await push(owner, row);
    const [result] = await push(owner, {
      ...row,
      title: 'Older title',
      meta_updated_at: '2026-06-01T10:00:00Z',
    });
    expect(result?.status).toBe('stale');
    expect(result?.row).toMatchObject({ title: 'Newer title' });
  });

  it('does not let a device clock from the future win every conflict', async () => {
    const row = docRow({ meta_updated_at: '2100-01-01T00:00:00Z' });
    await push(owner, row);
    const { rows } = await h.admin.query(
      'select meta_updated_at from writing.document where id = $1',
      [row.id],
    );
    expect(new Date(rows[0].meta_updated_at).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("never lets one account write to or see another account's documents", async () => {
    const row = docRow({ title: 'Owner only' });
    await push(owner, row);
    const [result] = await push(member, {
      ...row,
      title: 'Hijacked',
      meta_updated_at: new Date().toISOString(),
    });
    expect(result?.status).toBe('rejected');
    const { rows } = await h.admin.query('select title from writing.document where id = $1', [
      row.id,
    ]);
    expect(rows[0].title).toBe('Owner only');

    expect((await pull(member)).changes.some((c) => c.id === row.id)).toBe(false);
    expect((await bodySync(member, row.id, paragraphDoc('x'))).statusCode).toBe(404);
  });

  it('rejects malformed mutations without failing the batch', async () => {
    const good = docRow();
    const results = await push(owner, { id: 'not-a-uuid', kind: 'note' }, good);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'applied']);
  });

  it('merges a document body edited on two devices while offline', async () => {
    const row = docRow({ kind: 'sermon', title: 'The Word' });
    await push(owner, row);

    const laptop = paragraphDoc('In the beginning was the Word.');
    expect((await bodySync(owner, row.id, laptop)).statusCode).toBe(200);
    const ipad = new Y.Doc();
    await bodySync(owner, row.id, ipad, false);
    expect(textOf(ipad)).toBe('In the beginning was the Word.');

    // Both go offline and edit.
    append(laptop, 'And the Word was with God.');
    append(ipad, 'Introduction.', 0);

    await bodySync(owner, row.id, laptop); // laptop had seen everything: no merge snapshot
    let revisions = await h.admin.query(
      "select reason from writing.document_revision where document_id = $1 and reason = 'before_merge'",
      [row.id],
    );
    expect(revisions.rows).toEqual([]);

    await bodySync(owner, row.id, ipad); // iPad had not seen the laptop's edit: snapshot, then merge
    revisions = await h.admin.query(
      "select reason, content_text from writing.document_revision where document_id = $1 and reason = 'before_merge'",
      [row.id],
    );
    expect(revisions.rows).toEqual([
      {
        reason: 'before_merge',
        content_text: 'In the beginning was the Word.\nAnd the Word was with God.',
      },
    ]);

    await bodySync(owner, row.id, laptop);
    const merged = 'Introduction.\nIn the beginning was the Word.\nAnd the Word was with God.';
    expect(textOf(laptop)).toBe(merged);
    expect(textOf(ipad)).toBe(merged);

    const { rows } = await h.admin.query(
      'select content_text, content, version from writing.document where id = $1',
      [row.id],
    );
    expect(rows[0].content_text).toBe(merged);
    expect(rows[0].content.content[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Introduction.' }],
    });
  });

  it('refuses a corrupt update and an unknown document', async () => {
    const row = docRow();
    await push(owner, row);
    const bad = await h.app.inject({
      method: 'POST',
      url: `/api/docs/${row.id}/sync`,
      headers: { cookie: owner },
      payload: {
        sv: toBase64(new Uint8Array([0])),
        update: toBase64(new Uint8Array([9, 9, 9, 9, 9])),
      },
    });
    expect(bad.statusCode).toBe(400);
    expect((await bodySync(owner, randomUUID(), paragraphDoc('x'))).statusCode).toBe(404);
  });

  it('never skips a change whose transaction commits after later ones', async () => {
    const start = (await pull(owner)).cursor;

    // A slow transaction writes first and stays open...
    const slow = new pg.Client({ connectionString: urlFor(h.dbName) });
    await slow.connect();
    const lateId = randomUUID();
    await slow.query('begin');
    await slow.query(
      `insert into writing.document (id, user_id, kind, title) values ($1, $2, 'note', 'Late')`,
      [lateId, h.ownerId],
    );

    // ...while a later change commits and a device pulls.
    const early = docRow({ title: 'Early' });
    await push(owner, early);
    const during = await pull(owner, start);
    expect(during.changes.map((c) => c.id)).not.toContain(lateId);

    await slow.query('commit');
    await slow.end();

    // Pulling on from where the device stopped still delivers both.
    const seen = new Set(during.changes.map((c) => c.id));
    let cursor = during.cursor;
    for (let i = 0; i < 3; i++) {
      const next = await pull(owner, cursor);
      for (const c of next.changes) seen.add(c.id);
      cursor = next.cursor;
    }
    expect(seen).toContain(lateId);
    expect(seen).toContain(early.id);
  });

  it('reports deletions as tombstones', async () => {
    const row = docRow();
    await push(owner, row);
    const { cursor } = await pull(owner);
    await h.admin.query('delete from writing.document where id = $1', [row.id]);
    const next = await pull(owner, cursor);
    expect(next.changes).toContainEqual({ table: 'writing.document', id: row.id, row: null });
  });

  it('keeps versions of a body: automatic, saved by hand, and before a restore', async () => {
    const row = docRow({ title: 'Versions' });
    await push(owner, row);
    const device = paragraphDoc('First draft.');
    await bodySync(owner, row.id, device);
    append(device, 'Second paragraph.');
    await bodySync(owner, row.id, device);

    const list = async (cookie = owner) => {
      const res = await h.app.inject({
        url: `/api/docs/${row.id}/revisions`,
        headers: { cookie },
      });
      return {
        status: res.statusCode,
        body: res.json() as { revisions: Record<string, unknown>[] },
      };
    };
    // The text before the second change was kept automatically.
    const auto = (await list()).body.revisions;
    expect(auto).toHaveLength(1);
    expect(auto[0]).toMatchObject({ reason: 'autosnapshot', preview: 'First draft.' });

    // A third change within ten minutes takes no new automatic version.
    append(device, 'Third.');
    await bodySync(owner, row.id, device);
    expect((await list()).body.revisions).toHaveLength(1);

    const save = await h.app.inject({
      method: 'POST',
      url: `/api/docs/${row.id}/revisions`,
      headers: { cookie: owner },
      payload: { reason: 'manual', label: 'Sent to elders' },
    });
    expect(save.statusCode).toBe(200);
    const saved = (await list()).body.revisions[0] as { id: string };
    expect(saved).toMatchObject({ reason: 'manual', label: 'Sent to elders' });
    const one = await h.app.inject({
      url: `/api/docs/${row.id}/revisions/${saved.id}`,
      headers: { cookie: owner },
    });
    expect(one.json().content_text).toBe('First draft.\nSecond paragraph.\nThird.');

    // Another account sees none of it.
    expect((await list(member)).status).toBe(404);
    const other = await h.app.inject({
      url: `/api/docs/${row.id}/revisions/${saved.id}`,
      headers: { cookie: member },
    });
    expect(other.statusCode).toBe(404);
  });
  it('keeps the link and citation indexes in step with the body, whatever arrives first', async () => {
    const a = docRow({ title: 'Links from here' });
    const b = docRow({ title: 'Linked to' });
    const mine = docRow({ title: 'Not yours' });
    expect(await push(owner, a)).toEqual([{ status: 'applied' }]);
    expect(await push(member, mine)).toEqual([{ status: 'applied' }]);
    const source = {
      id: randomUUID(),
      kind: 'book',
      title: 'A book',
      updated_at: new Date().toISOString(),
    };
    const cite = {
      id: randomUUID(),
      source_id: source.id,
      kind: 'reference',
      locator: 'p. 3',
      verification: 'unverified',
      updated_at: new Date().toISOString(),
    };
    // The body names a document and a citation the server has not seen yet,
    // and another account's document.
    const device = new Y.Doc();
    const p = new Y.XmlElement('paragraph');
    const link = (to: string, block = '') => {
      const el = new Y.XmlElement('docLink');
      el.setAttribute('documentId', to);
      el.setAttribute('blockId', block);
      el.setAttribute('label', 'x');
      return el;
    };
    const c = new Y.XmlElement('citation');
    c.setAttribute('citationId', cite.id);
    const c2 = new Y.XmlElement('citation');
    c2.setAttribute('citationId', cite.id);
    p.insert(0, [link(b.id), link(b.id, 'h1'), link(b.id), link(mine.id), c, c2]);
    device.getXmlFragment('default').insert(0, [p]);
    expect((await bodySync(owner, a.id, device)).statusCode).toBe(200);
    const index = async () => ({
      links: (
        await h.admin.query(
          'select to_document_id as to, to_block_id as block from writing.document_link where from_document_id = $1 order by 2',
          [a.id],
        )
      ).rows,
      cites: (
        await h.admin.query(
          'select citation_id as id, occurrences as n from writing.document_citation where document_id = $1',
          [a.id],
        )
      ).rows,
    });
    expect(await index()).toEqual({ links: [], cites: [] });

    expect(await push(owner, b)).toEqual([{ status: 'applied' }]);
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie: owner },
      payload: {
        mutations: [
          { table: 'writing.source', op: 'upsert', row: source },
          { table: 'writing.citation', op: 'upsert', row: cite },
        ],
      },
    });
    expect(res.json().results.map((r: { status: string }) => r.status)).toEqual([
      'applied',
      'applied',
    ]);
    expect(await index()).toEqual({
      links: [
        { to: b.id, block: '' },
        { to: b.id, block: 'h1' },
      ],
      cites: [{ id: cite.id, n: 2 }],
    });

    // Removing the links from the body removes them from the index.
    device.getXmlFragment('default').delete(0, 1);
    expect((await bodySync(owner, a.id, device)).statusCode).toBe(200);
    expect(await index()).toEqual({ links: [], cites: [] });
  });
});
