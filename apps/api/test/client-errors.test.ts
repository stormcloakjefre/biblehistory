/**
 * Errors reported from devices: kept for the owner, never readable by the app.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, integrationEnabled, OWNER, startHarness } from './harness.ts';

describe.skipIf(!integrationEnabled)('client error reports (integration)', () => {
  let h: Harness;
  let cookie: string;

  beforeAll(async () => {
    h = await startHarness();
    cookie = await h.signIn(OWNER);
  });
  afterAll(async () => {
    await h?.close();
  });

  const report = (payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
    h.app.inject({ method: 'POST', url: '/api/client-errors', headers, payload });

  it('keeps a report, with its account, and counts repeats instead of adding rows', async () => {
    const body = {
      kind: 'sync',
      message: 'TypeError: failed to fetch',
      stack: 'at cycle (engine.ts:120)',
      url: '/reader',
      app_version: '2026-12-10T00:00',
    };
    expect((await report(body, { cookie })).statusCode).toBe(204);
    expect((await report(body, { cookie })).statusCode).toBe(204);
    expect((await report({ ...body, message: 'Error: before sign-in' })).statusCode).toBe(204);
    const rows = (
      await h.admin.query(
        'select user_id, kind, message, repeats, url, app_version from core.client_error order by id',
      )
    ).rows;
    expect(rows).toEqual([
      {
        user_id: h.ownerId,
        kind: 'sync',
        message: 'TypeError: failed to fetch',
        repeats: 2,
        url: '/reader',
        app_version: '2026-12-10T00:00',
      },
      {
        user_id: null,
        kind: 'sync',
        message: 'Error: before sign-in',
        repeats: 1,
        url: '/reader',
        app_version: '2026-12-10T00:00',
      },
    ]);
  });

  it('refuses a malformed report', async () => {
    expect((await report({ kind: 'nonsense', message: 'x' }, { cookie })).statusCode).toBe(400);
    expect((await report({ kind: 'error', message: '' }, { cookie })).statusCode).toBe(400);
  });

  it("gives the app's role no way to read the reports", async () => {
    await expect(
      h.db.transaction().execute((tx) => tx.selectFrom('core.client_error').selectAll().execute()),
    ).rejects.toThrow(/permission denied/);
  });
});
