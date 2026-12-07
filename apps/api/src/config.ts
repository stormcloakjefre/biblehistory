import { resolve } from 'node:path';
import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.url(),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Set to "true" behind Caddy so client IPs (for rate limiting) come from X-Forwarded-For. */
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  /** Where original files are kept (the library volume). Uploads are off without it. */
  STORAGE_DIR: z.string().min(1).optional(),
  /** Semantic search with the local embedding model (4.1): 'on' (default) or 'off'. */
  EMBEDDINGS: z.enum(['on', 'off']).default('on'),
  /** Where the embedding model is downloaded to and kept. */
  MODEL_DIR: z.string().min(1).optional(),
});

export interface Config {
  databaseUrl: string;
  /** e.g. https://library.example.org — cookies and the CSRF origin check use it. */
  appOrigin: string;
  port: number;
  host: string;
  secureCookies: boolean;
  trustProxy: boolean;
  /** Absolute path of the file store; null turns personal uploads off. */
  storageDir?: string | null;
  /** Semantic search on (the model is loaded at the first search or indexing). */
  embeddings?: boolean;
  modelDir?: string | null;
  /** Embed users' uploads in the background (on unless set false). */
  indexUploads?: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  const appOrigin = new URL(e.APP_ORIGIN).origin;
  return {
    databaseUrl: e.DATABASE_URL,
    appOrigin,
    port: e.PORT,
    host: e.HOST,
    secureCookies: appOrigin.startsWith('https://'),
    trustProxy: e.TRUST_PROXY === 'true',
    storageDir: e.STORAGE_DIR ? resolve(e.STORAGE_DIR) : null,
    embeddings: e.EMBEDDINGS === 'on',
    modelDir: e.MODEL_DIR ? resolve(e.MODEL_DIR) : null,
  };
}
