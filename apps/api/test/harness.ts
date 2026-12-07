/**
 * A throwaway database with migrations applied, an owner and a member with
 * passwords, and the API connected as the restricted rlw_app role.
 * Needs TEST_DATABASE_ADMIN_URL and TEST_APP_PASSWORD (see .env.example).
 */

import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, type Db, migrate } from '@rlw/db';
import pg from 'pg';
import { buildApp } from '../src/app.ts';
import type { Adapters } from '../src/ask.ts';
import { hashPassword } from '../src/auth.ts';
import type { Embedder } from '../src/embeddings.ts';

export const adminBase = process.env.TEST_DATABASE_ADMIN_URL;
export const appPassword = process.env.TEST_APP_PASSWORD;
export const integrationEnabled = Boolean(adminBase && appPassword);

export const ORIGIN = 'https://library.test';
export const OWNER = { email: 'owner@example.org', password: 'correct horse battery staple' };
export const MEMBER = { email: 'member@example.org', password: 'another long passphrase' };

export function urlFor(database: string, user?: { name: string; password: string }) {
  const u = new URL(adminBase as string);
  u.pathname = `/${database}`;
  if (user) {
    u.username = user.name;
    u.password = user.password;
  }
  return u.toString();
}

export interface Harness {
  dbName: string;
  admin: pg.Client;
  db: Db;
  app: Awaited<ReturnType<typeof buildApp>>;
  ownerId: string;
  memberId: string;
  storageDir: string;
  /** A session cookie ("rlw_session=...") for the given account. */
  signIn(who: { email: string; password: string }): Promise<string>;
  close(): Promise<void>;
}

export async function startHarness(
  opts: { embedder?: Embedder; adapters?: Adapters } = {},
): Promise<Harness> {
  const dbName = `rlw_test_${randomBytes(4).toString('hex')}`;
  const server = new pg.Client({ connectionString: adminBase });
  await server.connect();
  await server.query(`create database ${dbName}`);
  await server.end();

  await migrate(urlFor(dbName));
  const admin = new pg.Client({ connectionString: urlFor(dbName) });
  await admin.connect();

  const ids: Record<string, string> = {};
  for (const [person, role, name] of [
    [OWNER, 'owner', 'Owner'],
    [MEMBER, 'member', 'Member'],
  ] as const) {
    const { rows } = await admin.query<{ id: string }>(
      'insert into core.app_user (email, display_name, role) values ($1, $2, $3) returning id',
      [person.email, name, role],
    );
    ids[role] = rows[0]?.id as string;
    await admin.query('insert into core.credential (user_id, password_hash) values ($1, $2)', [
      ids[role],
      await hashPassword(person.password),
    ]);
  }

  const storageDir = await mkdtemp(join(tmpdir(), 'rlw-files-'));
  const db = createDb(urlFor(dbName, { name: 'rlw_app', password: appPassword as string }));
  const app = await buildApp({
    db,
    logger: false,
    embedder: opts.embedder ?? null,
    adapters: opts.adapters ?? {},
    config: {
      databaseUrl: '',
      appOrigin: ORIGIN,
      port: 0,
      host: '127.0.0.1',
      secureCookies: true,
      trustProxy: false,
      storageDir,
      // Tests index uploads themselves (indexUploads), not on a timer.
      indexUploads: false,
    },
  });

  return {
    dbName,
    admin,
    db,
    app,
    ownerId: ids.owner as string,
    memberId: ids.member as string,
    storageDir,
    async signIn(who) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: who });
      if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.statusCode}`);
      const header = res.headers['set-cookie'];
      return String(Array.isArray(header) ? header[0] : header).split(';')[0] as string;
    },
    async close() {
      await app.close();
      await db.destroy();
      await admin.end();
      const s = new pg.Client({ connectionString: adminBase });
      await s.connect();
      await s.query(`drop database if exists ${dbName} with (force)`);
      await s.end();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
}
