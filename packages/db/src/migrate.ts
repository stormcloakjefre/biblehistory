import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** db/migrations at the repository root (overridable for deployed builds). */
export function defaultMigrationsDir(): string {
  return (
    process.env.MIGRATIONS_DIR ??
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../db/migrations')
  );
}

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

/**
 * Apply db/migrations/NNNN_*.sql in order, each in its own transaction.
 * Applied migrations are recorded with a checksum; editing one that has
 * already run is an error (add a new migration instead).
 */
export async function migrate(
  adminUrl: string,
  dir: string = defaultMigrationsDir(),
  log: (msg: string) => void = () => {},
): Promise<MigrationResult> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    // One migrator at a time (e.g. two containers starting together).
    await client.query(`select pg_advisory_lock(hashtext('rlw.schema_migration'))`);
    await client.query(`
      create table if not exists public.schema_migration (
        name        text primary key,
        checksum    text not null,
        applied_at  timestamptz not null default now()
      )`);
    const done = new Map<string, string>(
      (
        await client.query<{ name: string; checksum: string }>(
          'select name, checksum from public.schema_migration',
        )
      ).rows.map((r) => [r.name, r.checksum]),
    );
    const files = (await readdir(dir)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
    const result: MigrationResult = { applied: [], alreadyApplied: [] };
    for (const name of files) {
      const sql = await readFile(join(dir, name), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = done.get(name);
      if (previous !== undefined) {
        if (previous !== checksum) {
          throw new Error(
            `migration ${name} was edited after it was applied; add a new migration instead`,
          );
        }
        result.alreadyApplied.push(name);
        continue;
      }
      log(`applying ${name}`);
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into public.schema_migration (name, checksum) values ($1, $2)', [
          name,
          checksum,
        ]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw new Error(`migration ${name} failed: ${(err as Error).message}`);
      }
      result.applied.push(name);
    }
    const unknown = [...done.keys()].filter((n) => !files.includes(n));
    if (unknown.length > 0) {
      throw new Error(
        `database has migrations this code does not know about: ${unknown.join(', ')}`,
      );
    }
    return result;
  } finally {
    await client
      .query(`select pg_advisory_unlock(hashtext('rlw.schema_migration'))`)
      .catch(() => {});
    await client.end();
  }
}
