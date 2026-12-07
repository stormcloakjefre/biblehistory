import { createDb, sql } from '@rlw/db';
import { buildApp } from './app.ts';
import { adaptersFromEnv } from './ask.ts';
import { loadConfig } from './config.ts';
import { localEmbedder } from './embeddings.ts';

const config = loadConfig();
const db = createDb(config.databaseUrl);
const embedder = config.embeddings ? localEmbedder(config.modelDir ?? null) : null;
const app = await buildApp({ db, config, embedder, adapters: adaptersFromEnv() });

const purge = setInterval(() => {
  sql`select core.session_purge_expired()`
    .execute(db)
    .catch((err) => app.log.warn({ err }, 'session purge failed'));
}, 6 * 3600_000);
purge.unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(purge);
    await app.close();
    await db.destroy();
    process.exit(0);
  });
}

await app.listen({ host: config.host, port: config.port });
