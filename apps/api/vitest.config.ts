import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Local runs pick up TEST_* settings from the repository's .env; CI sets them directly.
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Test files share one PostgreSQL cluster. Transaction ids, and so the sync
// horizon (pg_snapshot_xmin), are cluster-wide: an import running in one test
// database holds back the horizon the sync tests see in another. Run the
// files one after another.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 60_000, fileParallelism: false },
});
