/**
 * Regenerate src/generated.ts (TypeScript types for every table) from a
 * database migrated to the latest schema. CI fails if the committed file is
 * out of date.
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error('DATABASE_ADMIN_URL is not set (see .env.example)');
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
execFileSync(
  'kysely-codegen',
  [
    '--dialect',
    'postgres',
    '--url',
    url,
    '--include-pattern',
    '(core|library|study|writing|ai).*',
    '--out-file',
    resolve(here, 'generated.ts'),
  ],
  { stdio: 'inherit' },
);
