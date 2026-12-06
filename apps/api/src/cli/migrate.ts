// Deployed entry point for migrations (bundled; MIGRATIONS_DIR points at db/migrations).
import { migrate } from '@rlw/db';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error('DATABASE_ADMIN_URL is not set');
  process.exit(1);
}
const result = await migrate(url, undefined, (m) => console.log(m));
console.log(
  `migrations: ${result.applied.length} applied, ${result.alreadyApplied.length} up to date`,
);
