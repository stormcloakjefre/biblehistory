/**
 * Embed the shared library for semantic search (4.1), with the schema-owner
 * connection (DATABASE_ADMIN_URL). Only editions whose text, chunking or
 * model changed since their last run are done, and each edition is its own
 * transaction, so the job can be stopped and run again.
 *
 *   pnpm --filter @rlw/api embed                 every shared edition that needs it
 *   pnpm --filter @rlw/api embed -- --edition ID  one edition (also an upload)
 *
 * MODEL_DIR says where the model is kept (downloaded on the first run).
 */
import { parseArgs } from 'node:util';
import { CHUNKER_VERSION } from '@rlw/core';
import { createDb, sql } from '@rlw/db';
import { indexEdition, localEmbedder } from '../embeddings.ts';

const { values } = parseArgs({ options: { edition: { type: 'string' } } });
const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error('DATABASE_ADMIN_URL is not set.');
  process.exit(1);
}
const db = createDb(url, 2);
const embedder = localEmbedder(process.env.MODEL_DIR ?? null);

const editions = (
  await sql<{ id: string; title: string }>`
    select e.id, e.title from library.edition e
      left join ai.chunk_state s on s.edition_id = e.id and s.model_id = ${embedder.modelId}
     where e.status = 'ready'
       and (${values.edition ?? null}::uuid is null and not e.uploaded_by_user
            or e.id = ${values.edition ?? null}::uuid)
       and (${values.edition ?? null}::uuid is not null or s.edition_id is null
            or s.text_version <> e.text_version or s.chunker_version <> ${CHUNKER_VERSION})
     order by e.title`.execute(db)
).rows;
console.log(`${editions.length} edition(s) to embed.`);
for (const [i, e] of editions.entries()) {
  const t = Date.now();
  const r = await db.transaction().execute((tx) => indexEdition(tx, e.id, embedder));
  console.log(
    `[${i + 1}/${editions.length}] ${e.title}: ${r.chunks} chunks, ${r.embedded} embedded, ${r.removed} removed (${Math.round((Date.now() - t) / 1000)} s)`,
  );
}
await db.destroy();
