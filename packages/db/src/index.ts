import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';
import type { DB } from './generated.ts';

export type { DB } from './generated.ts';
export { defaultMigrationsDir, migrate } from './migrate.ts';
export { sql };

export type Db = Kysely<DB>;
export type Tx = Transaction<DB>;

/** Connection pool for the API server, connected as the restricted app role. */
export function createDb(connectionString: string, max = 10): Db {
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max }) }),
  });
}

/**
 * Run `fn` in a transaction scoped to one user. Row-level security policies
 * read app.user_id, so every query inside sees only that user's data (plus
 * the shared library). `set_config(..., true)` lasts for this transaction
 * only, so a pooled connection never carries one user's identity into the
 * next request.
 */
export function withUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.user_id', ${userId}, true)`.execute(tx);
    return fn(tx);
  });
}
