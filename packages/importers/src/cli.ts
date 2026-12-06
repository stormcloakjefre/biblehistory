/**
 * pnpm --filter @rlw/importers import <key …|all> [--from <folder>]
 *
 * Connects with DATABASE_ADMIN_URL (the schema owner) and stores original
 * files under STORAGE_DIR. --from reads already-downloaded files instead of
 * fetching them.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { CATALOGUE, catalogueEntry } from './catalogue.ts';
import { fetchEntry } from './fetch.ts';
import { loadEdition } from './load.ts';

const args = process.argv.slice(2);
const fromAt = args.indexOf('--from');
const from = fromAt >= 0 ? args[fromAt + 1] : undefined;
const keys = args.filter((a, i) => !a.startsWith('--') && (fromAt < 0 || i !== fromAt + 1));

if (keys.length === 0) {
  console.log('Usage: import <key …|all> [--from <folder>]\n\nSources:');
  for (const e of CATALOGUE)
    console.log(
      `  ${e.key.padEnd(12)} ${e.edition.title}${e.ownerPrivate ? ' (private to the owner)' : ''}`,
    );
  process.exit(1);
}
const url = process.env.DATABASE_ADMIN_URL;
// A relative STORAGE_DIR (as in .env) is relative to the repository root.
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const storageDir = process.env.STORAGE_DIR && resolve(repoRoot, process.env.STORAGE_DIR);
if (!url || !storageDir) {
  console.error('DATABASE_ADMIN_URL and STORAGE_DIR must be set');
  process.exit(1);
}
const unknown = keys.filter((k) => k !== 'all' && !catalogueEntry(k));
if (unknown.length > 0) {
  console.error(`unknown source: ${unknown.join(', ')}`);
  process.exit(1);
}
const entries = keys.includes('all')
  ? CATALOGUE
  : keys.map((k) => catalogueEntry(k) as (typeof CATALOGUE)[number]);

const client = new pg.Client({ connectionString: url });
await client.connect();
let failed = false;
try {
  for (const entry of entries) {
    const t0 = Date.now();
    try {
      const fetched = await fetchEntry(entry, from);
      const result = await loadEdition(client, entry, fetched, storageDir);
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      if (result.status === 'unchanged') console.log(`${entry.key}: already imported, unchanged`);
      else
        console.log(
          `${entry.key}: ${result.passages} passages, ${result.sections} sections, ${result.pages} pages, ${result.warnings} warnings (${secs}s)`,
        );
    } catch (err) {
      failed = true;
      console.error(`${entry.key}: ${(err as Error).message}`);
    }
  }
} finally {
  await client.end();
}
process.exit(failed ? 1 : 0);
