/**
 * pnpm --filter @rlw/importers import <key …|all|new|links|crossrefs|lexicon|versification> [--from <folder>]
 *
 * `new` imports only the catalogue's texts not yet in the library, without
 * downloading the others again to check them (`all` re-checks every one).
 * `links` refreshes the list of sources elsewhere (metadata and links only);
 * `crossrefs` loads the OpenBible.info cross-references; `lexicon` loads
 * Strong's Hebrew and Greek dictionaries; `versification` loads the mapping
 * between Hebrew, Greek and English verse numbering; `all` imports every text
 * and all of those.
 *
 * Connects with DATABASE_ADMIN_URL (the schema owner) and stores original
 * files under STORAGE_DIR. --from reads already-downloaded files instead of
 * fetching them.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { CATALOGUE, catalogueEntry } from './catalogue.ts';
import { loadCrossReferences } from './crossrefs.ts';
import { fetchEntry } from './fetch.ts';
import { loadLexicons } from './lexicon.ts';
import { loadExternalResources } from './links.ts';
import { loadEdition, syncArrangement } from './load.ts';
import { loadVersification } from './versification.ts';

const args = process.argv.slice(2);
const fromAt = args.indexOf('--from');
const from = fromAt >= 0 ? args[fromAt + 1] : undefined;
const keys = args.filter((a, i) => !a.startsWith('--') && (fromAt < 0 || i !== fromAt + 1));

if (keys.length === 0) {
  console.log(
    'Usage: import <key …|all|new|links|crossrefs|lexicon|versification> [--from <folder>]\n\nSources:',
  );
  for (const e of CATALOGUE)
    console.log(
      `  ${e.key.padEnd(22)} ${e.edition.title}${e.ownerPrivate ? ' (private to the owner)' : ''}`,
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
const SPECIAL = ['all', 'new', 'links', 'crossrefs', 'lexicon', 'versification'];
const unknown = keys.filter((k) => !SPECIAL.includes(k) && !catalogueEntry(k));
if (unknown.length > 0) {
  console.error(`unknown source: ${unknown.join(', ')}`);
  process.exit(1);
}
const withLinks = keys.includes('all') || keys.includes('links');
const withCrossRefs = keys.includes('all') || keys.includes('crossrefs');
const withLexicon = keys.includes('all') || keys.includes('lexicon');
const withVersification = keys.includes('all') || keys.includes('versification');
let entries = keys.some((k) => k === 'all' || k === 'new')
  ? CATALOGUE
  : keys
      .filter((k) => !SPECIAL.includes(k))
      .map((k) => catalogueEntry(k) as (typeof CATALOGUE)[number]);

const client = new pg.Client({ connectionString: url });
await client.connect();
if (keys.includes('new') && !keys.includes('all')) {
  const { rows } = await client.query<{ catalogue_key: string }>(
    'select distinct catalogue_key from library.edition where catalogue_key is not null',
  );
  const have = new Set(rows.map((r) => r.catalogue_key));
  entries = entries.filter((e) => !have.has(e.key));
  console.log(`new: ${entries.length} of ${CATALOGUE.length} sources not yet imported`);
}
if (withLinks) console.log(`links: ${await loadExternalResources(client)} sources elsewhere`);
let failed = false;
try {
  if (withCrossRefs) {
    try {
      const r = await loadCrossReferences(client, storageDir, from);
      console.log(
        r.status === 'unchanged'
          ? 'crossrefs: already imported, unchanged'
          : `crossrefs: ${r.pairs} pairs, ${r.skipped} lines skipped`,
      );
    } catch (err) {
      failed = true;
      console.error(`crossrefs: ${(err as Error).message}`);
    }
  }
  if (withLexicon) {
    try {
      for (const r of await loadLexicons(client, storageDir, from))
        console.log(
          r.status === 'unchanged'
            ? `${r.key}: already imported, unchanged`
            : `${r.key}: ${r.entries} entries`,
        );
    } catch (err) {
      failed = true;
      console.error(`lexicon: ${(err as Error).message}`);
    }
  }
  if (withVersification) {
    try {
      const r = await loadVersification(client, storageDir, from);
      console.log(
        r.status === 'unchanged'
          ? 'versification: already imported, unchanged'
          : `versification: ${r.rules} rules, ${r.passages} passages renumbered`,
      );
    } catch (err) {
      failed = true;
      console.error(`versification: ${(err as Error).message}`);
    }
  }
  for (const entry of entries) {
    const t0 = Date.now();
    try {
      const fetched = await fetchEntry(entry, from);
      const result = await loadEdition(client, entry, fetched, storageDir);
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      if (result.status === 'unchanged')
        console.log(
          `${entry.key}: already imported, unchanged${result.markupUpdated ? ` (formatting updated in ${result.markupUpdated} passages)` : ''}`,
        );
      else
        console.log(
          `${entry.key}: ${result.passages} passages, ${result.sections} sections, ${result.pages} pages, ${result.warnings} warnings (${secs}s)`,
        );
    } catch (err) {
      failed = true;
      console.error(`${entry.key}: ${(err as Error).message}`);
    }
  }
  // After the imports, so books just imported are arranged too.
  const arranged = await syncArrangement(client, CATALOGUE);
  if (arranged > 0) console.log(`shelves: ${arranged} books' titles or shelves brought up to date`);
} finally {
  await client.end();
}
process.exit(failed ? 1 : 0);
