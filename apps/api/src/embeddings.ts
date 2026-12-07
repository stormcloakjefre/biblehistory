/**
 * Semantic search (milestone 4.1, architecture §5.2).
 *
 * Embeddings come from a small open multilingual model run in this process
 * (multilingual-e5-small via transformers.js, 384 dimensions, ~130 MB,
 * downloaded once into MODEL_DIR), so they cost nothing and no text leaves
 * the server. Chunks are runs of passages (chunkPassages in @rlw/core), so a
 * match always maps back to exact passages.
 *
 *   indexEdition   chunk an edition and embed what changed (content hash)
 *   startIndexer   background: users' uploads after upload, correction, re-read
 *   semanticHits   the chunks nearest a query, as passages
 *
 * The shared library is embedded once by `pnpm --filter @rlw/api embed`.
 */
import { createHash } from 'node:crypto';
import { CHUNKER_VERSION, chunkPassages } from '@rlw/core';
import { type Db, sql, type Tx, withUser } from '@rlw/db';

export interface Embedder {
  /** ai.embedding_model.id of the model. */
  modelId: number;
  dims: number;
  /** One unit vector per text; queries and passages are prefixed as the model expects. */
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
}

/** The local model, loaded the first time it is used. */
export function localEmbedder(cacheDir: string | null = null): Embedder {
  let pipe: Promise<(t: string[], o: object) => Promise<{ tolist(): number[][] }>> | null = null;
  const load = () => {
    pipe ??= import('@huggingface/transformers').then(async ({ pipeline, env }) => {
      if (cacheDir) env.cacheDir = cacheDir;
      return (await pipeline('feature-extraction', 'Xenova/multilingual-e5-small', {
        dtype: 'q8',
      })) as unknown as (t: string[], o: object) => Promise<{ tolist(): number[][] }>;
    });
    pipe.catch(() => {
      pipe = null;
    });
    return pipe;
  };
  return {
    modelId: 1,
    dims: 384,
    async embed(texts, kind) {
      const run = await load();
      const out = await run(
        texts.map((t) => `${kind === 'query' ? 'query' : 'passage'}: ${t}`),
        { pooling: 'mean', normalize: true },
      );
      return out.tolist();
    },
  };
}

const vector = (v: number[]) => `[${v.map((x) => x.toFixed(6)).join(',')}]`;
const BATCH = 32;

export interface Indexed {
  chunks: number;
  embedded: number;
  removed: number;
}

/**
 * Chunk an edition and embed the chunks that are new or changed. Unchanged
 * chunks (same passages, same text) keep their vectors.
 */
export async function indexEdition(tx: Tx, editionId: string, e: Embedder): Promise<Indexed> {
  const passages = (
    await sql<{ id: string; text: string; section_id: string | null; kind: string }>`
      select id, text, section_id, kind from library.passage
       where edition_id = ${editionId} order by seq`.execute(tx)
  ).rows;
  const chunks = chunkPassages(passages).map((c) => ({
    ...c,
    hash: createHash('sha256').update(`${c.start}\n${c.end}\n${c.text}`).digest(),
  }));
  const existing = (
    await sql<{ id: string; hash: Buffer }>`
      select id, content_hash as hash from ai.library_chunk
       where edition_id = ${editionId} and chunker_version = ${CHUNKER_VERSION}`.execute(tx)
  ).rows;
  const keep = new Map(existing.map((r) => [r.hash.toString('hex'), r.id]));
  const wanted = new Set(chunks.map((c) => c.hash.toString('hex')));
  const stale = existing.filter((r) => !wanted.has(r.hash.toString('hex'))).map((r) => r.id);
  const removed = (
    await sql`delete from ai.library_chunk
               where edition_id = ${editionId}
                 and (chunker_version <> ${CHUNKER_VERSION} or id = any(${stale}::uuid[]))`.execute(
      tx,
    )
  ).numAffectedRows;
  const fresh = chunks.filter((c) => !keep.has(c.hash.toString('hex')));
  for (let i = 0; i < fresh.length; i += 1000) {
    const part = fresh.slice(i, i + 1000);
    await sql`
      insert into ai.library_chunk (edition_id, start_passage_id, end_passage_id, text,
                                    content_hash, chunker_version)
      select ${editionId}, s, e, t, h, ${CHUNKER_VERSION}
        from unnest(${part.map((c) => c.start)}::uuid[], ${part.map((c) => c.end)}::uuid[],
                    ${part.map((c) => c.text)}::text[], ${part.map((c) => c.hash)}::bytea[])
          as x(s, e, t, h)`.execute(tx);
  }
  // Every chunk without a vector from this model (new ones, or a new model).
  const todo = (
    await sql<{ id: string; text: string }>`
      select c.id, c.text from ai.library_chunk c
       where c.edition_id = ${editionId}
         and not exists (select 1 from ai.library_chunk_embedding x
                          where x.chunk_id = c.id and x.model_id = ${e.modelId})`.execute(tx)
  ).rows;
  for (let i = 0; i < todo.length; i += BATCH) {
    const part = todo.slice(i, i + BATCH);
    const vectors = await e.embed(
      part.map((c) => c.text),
      'passage',
    );
    await sql`
      insert into ai.library_chunk_embedding (chunk_id, model_id, embedding)
      select c, ${e.modelId}, v::vector
        from unnest(${part.map((c) => c.id)}::uuid[], ${vectors.map(vector)}::text[]) as x(c, v)`.execute(
      tx,
    );
  }
  await sql`
    insert into ai.chunk_state (edition_id, model_id, text_version, chunker_version, chunks)
    select ${editionId}, ${e.modelId}, text_version, ${CHUNKER_VERSION}, ${chunks.length}
      from library.edition where id = ${editionId}
    on conflict (edition_id, model_id) do update
       set text_version = excluded.text_version, chunker_version = excluded.chunker_version,
           chunks = excluded.chunks, updated_at = now()`.execute(tx);
  return { chunks: chunks.length, embedded: todo.length, removed: Number(removed ?? 0) };
}

/** Embed users' uploads that are new or changed, each as its owner. */
export async function indexUploads(
  db: Db,
  e: Embedder,
  log: { error: (o: object, m: string) => void },
): Promise<number> {
  const due = (
    await sql<{ edition_id: string; owner_user_id: string }>`
      select * from ai.uploads_to_index(${e.modelId}::smallint, ${CHUNKER_VERSION})`.execute(db)
  ).rows;
  let done = 0;
  for (const d of due) {
    try {
      await withUser(db, d.owner_user_id, (tx) => indexEdition(tx, d.edition_id, e));
      done++;
    } catch (err) {
      log.error({ err, edition: d.edition_id }, 'indexing an upload failed');
    }
  }
  return done;
}

export function startIndexer(
  db: Db,
  e: Embedder,
  log: { error: (o: object, m: string) => void },
  every = 30_000,
) {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    indexUploads(db, e, log)
      .catch((err) => log.error({ err }, 'indexing uploads failed'))
      .finally(() => {
        busy = false;
      });
  }, every);
  timer.unref();
  return () => clearInterval(timer);
}

export interface SemanticHit {
  chunk_id: string;
  edition_id: string;
  start_passage_id: string;
  end_passage_id: string;
  text: string;
  similarity: number;
}

/** The chunks nearest a query, among the editions this user can read. */
export async function semanticHits(
  tx: Tx,
  e: Embedder,
  query: string,
  { edition, limit = 50 }: { edition?: string; limit?: number } = {},
): Promise<SemanticHit[]> {
  const [v] = await e.embed([query], 'query');
  if (!v) return [];
  const q = vector(v);
  // Enough candidates from the index for row-level security and the edition filter.
  await sql`set local hnsw.ef_search = 200`.execute(tx);
  return (
    await sql<SemanticHit>`
      select c.id as chunk_id, c.edition_id, c.start_passage_id, c.end_passage_id, c.text,
             1 - (x.embedding::vector(384) <=> ${q}::vector(384)) as similarity
        from ai.library_chunk_embedding x
        join ai.library_chunk c on c.id = x.chunk_id
       where x.model_id = ${e.modelId}
         and (${edition ?? null}::uuid is null or c.edition_id = ${edition ?? null}::uuid)
       order by x.embedding::vector(384) <=> ${q}::vector(384)
       limit ${limit}`.execute(tx)
  ).rows;
}
