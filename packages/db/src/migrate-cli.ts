import { migrate } from './migrate.ts';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error('DATABASE_ADMIN_URL is not set (see .env.example)');
  process.exit(1);
}
const result = await migrate(url, undefined, (m) => console.log(m));
console.log(
  `migrations: ${result.applied.length} applied, ${result.alreadyApplied.length} already up to date`,
);
