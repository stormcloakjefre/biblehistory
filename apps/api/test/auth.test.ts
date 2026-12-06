/**
 * Integration tests against a real PostgreSQL (with pgvector). Each run
 * creates a throwaway database, applies db/migrations, and talks to it as the
 * restricted rlw_app role, so row-level security is exercised for real.
 *
 *   TEST_DATABASE_ADMIN_URL  superuser/owner connection to any database (e.g. .../postgres)
 *   TEST_APP_PASSWORD        password of the rlw_app role
 */
import { randomBytes } from 'node:crypto';
import { createDb, type Db, migrate } from '@rlw/db';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { hashPassword } from '../src/auth.ts';
import type { Config } from '../src/config.ts';

const adminBase = process.env.TEST_DATABASE_ADMIN_URL;
const appPassword = process.env.TEST_APP_PASSWORD;
const enabled = Boolean(adminBase && appPassword);

const ORIGIN = 'https://library.test';
const OWNER = { email: 'owner@example.org', password: 'correct horse battery staple' };
const MEMBER = { email: 'member@example.org', password: 'another long passphrase' };

function urlFor(base: string, database: string, user?: { name: string; password: string }) {
  const u = new URL(base);
  u.pathname = `/${database}`;
  if (user) {
    u.username = user.name;
    u.password = user.password;
  }
  return u.toString();
}

describe.skipIf(!enabled)('auth and row-level security (integration)', () => {
  const dbName = `rlw_test_${randomBytes(4).toString('hex')}`;
  let admin: pg.Client;
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let memberId: string;

  const config: Config = {
    databaseUrl: '',
    appOrigin: ORIGIN,
    port: 0,
    host: '127.0.0.1',
    secureCookies: true,
    trustProxy: false,
  };

  beforeAll(async () => {
    const server = new pg.Client({ connectionString: adminBase });
    await server.connect();
    await server.query(`create database ${dbName}`);
    await server.end();

    const adminUrl = urlFor(adminBase as string, dbName);
    await migrate(adminUrl);
    admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();

    for (const [person, role, name] of [
      [OWNER, 'owner', 'Owner'],
      [MEMBER, 'member', 'Member'],
    ] as const) {
      const { rows } = await admin.query<{ id: string }>(
        `insert into core.app_user (email, display_name, role) values ($1, $2, $3) returning id`,
        [person.email, name, role],
      );
      const id = rows[0]?.id as string;
      if (role === 'member') memberId = id;
      await admin.query('insert into core.credential (user_id, password_hash) values ($1, $2)', [
        id,
        await hashPassword(person.password),
      ]);
    }

    db = createDb(
      urlFor(adminBase as string, dbName, { name: 'rlw_app', password: appPassword as string }),
    );
    app = await buildApp({ db, config: { ...config }, logger: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.destroy();
    await admin?.end();
    const server = new pg.Client({ connectionString: adminBase });
    await server.connect();
    await server.query(`drop database if exists ${dbName} with (force)`);
    await server.end();
  });

  const login = (body: object, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: body, headers });

  const sessionCookie = (res: { headers: Record<string, unknown> }) => {
    const header = res.headers['set-cookie'];
    const raw = (Array.isArray(header) ? header[0] : header) as string;
    return raw.split(';')[0] as string;
  };

  it('reports health', async () => {
    const res = await app.inject({ url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('requires a session for /api/me', async () => {
    expect((await app.inject({ url: '/api/me' })).statusCode).toBe(401);
  });

  it('rejects a wrong password and an unknown email the same way', async () => {
    const wrong = await login({ email: OWNER.email, password: 'not the password' });
    const unknown = await login({ email: 'nobody@example.org', password: 'whatever' });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it('signs in with a secure, http-only, same-site session cookie', async () => {
    const res = await login(OWNER);
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email: OWNER.email, role: 'owner' });
    const header = String(res.headers['set-cookie']);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Secure/i);
    expect(header).toMatch(/SameSite=Lax/i);

    const me = await app.inject({ url: '/api/me', headers: { cookie: sessionCookie(res) } });
    expect(me.json().user.email).toBe(OWNER.email);
  });

  it('lets row-level security decide who sees which accounts', async () => {
    const owner = sessionCookie(await login(OWNER));
    const member = sessionCookie(await login(MEMBER));
    const ownerView = (await app.inject({ url: '/api/users', headers: { cookie: owner } })).json();
    const memberView = (
      await app.inject({ url: '/api/users', headers: { cookie: member } })
    ).json();
    expect(ownerView.users.map((u: { email: string }) => u.email).sort()).toEqual([
      MEMBER.email,
      OWNER.email,
    ]);
    expect(memberView.users.map((u: { email: string }) => u.email)).toEqual([MEMBER.email]);
  });

  it('refuses state-changing requests from another origin', async () => {
    const res = await login(OWNER, { origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
    expect((await login(OWNER, { origin: ORIGIN })).statusCode).toBe(200);
  });

  it('accepts only JSON request bodies', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: `email=${OWNER.email}&password=x`,
      headers: { 'content-type': 'text/plain' },
    });
    expect(res.statusCode).toBe(415);
  });

  it('signs out: the old cookie stops working', async () => {
    const cookie = sessionCookie(await login(OWNER));
    expect(
      (await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } }))
        .statusCode,
    ).toBe(204);
    expect((await app.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('ends the sessions of a disabled account', async () => {
    const cookie = sessionCookie(await login(MEMBER));
    await admin.query('update core.app_user set disabled_at = now() where id = $1', [memberId]);
    expect((await app.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(401);
    expect((await login(MEMBER)).statusCode).toBe(401);
    await admin.query('update core.app_user set disabled_at = null where id = $1', [memberId]);
  });

  it('never lets the app role read passwords or sessions, or change roles', async () => {
    const appClient = new pg.Client({
      connectionString: urlFor(adminBase as string, dbName, {
        name: 'rlw_app',
        password: appPassword as string,
      }),
    });
    await appClient.connect();
    try {
      await expect(appClient.query('select * from core.credential')).rejects.toThrow(
        /permission denied/,
      );
      await expect(appClient.query('select * from core.session')).rejects.toThrow(
        /permission denied/,
      );
      await appClient.query(`select set_config('app.user_id', $1, false)`, [memberId]);
      await expect(
        appClient.query(`update core.app_user set role = 'owner' where id = $1`, [memberId]),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await appClient.end();
    }
  });

  it('rate-limits sign-in attempts', async () => {
    const limited = await buildApp({ db, config: { ...config }, logger: false });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        statuses.push(
          (
            await limited.inject({
              method: 'POST',
              url: '/api/auth/login',
              payload: { email: OWNER.email, password: 'x' },
            })
          ).statusCode,
        );
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      await limited.close();
    }
  });
});
