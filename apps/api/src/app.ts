import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { type Db, sql, withUser } from '@rlw/db';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type Adapters, registerAsk } from './ask.ts';
import {
  dummyPasswordHash,
  newSessionToken,
  SESSION_COOKIE,
  SESSION_TTL,
  SESSION_TTL_DAYS,
  tokenHash,
  verifyPassword,
} from './auth.ts';
import type { Config } from './config.ts';
import { registerCorrections } from './corrections.ts';
import { type Embedder, startIndexer } from './embeddings.ts';
import { registerLibrary } from './library.ts';
import { registerRevisions } from './revisions.ts';
import { registerSuggestions } from './suggest.ts';
import { registerSync } from './sync.ts';
import { registerUploads } from './uploads.ts';
import { registerUsage } from './usage.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, or null. Set from the session cookie on every request. */
    userId: string | null;
  }
}

export interface AppOptions {
  db: Db;
  config: Config;
  logger?: boolean;
  /** Semantic search (4.1); null or absent turns it off. */
  embedder?: Embedder | null;
  /** AI providers for Ask (4.2), by ai.provider.api; absent ones are skipped. */
  adapters?: Adapters;
}

const LoginBody = z.object({
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
});

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp({
  db,
  config,
  logger = true,
  embedder = null,
  adapters = {},
}: AppOptions) {
  const app = Fastify({
    logger: logger && { redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: config.trustProxy,
    bodyLimit: 1_048_576,
  });

  // Only JSON request bodies. A cross-site HTML form cannot send JSON without
  // a CORS preflight, which this server never approves.
  app.removeContentTypeParser('text/plain');

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.decorateRequest('userId', null);

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'DENY');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  // CSRF defence in depth: state-changing requests must come from our own origin.
  app.addHook('onRequest', async (req, reply) => {
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== config.appOrigin) {
      return reply.code(403).send({ error: 'forbidden_origin' });
    }
  });

  // Resolve the session cookie to a user.
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const r = await sql<{ user_id: string | null }>`
      select core.session_resolve(${tokenHash(token)}, ${SESSION_TTL}::interval) as user_id`.execute(
      db,
    );
    req.userId = r.rows[0]?.user_id ?? null;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.code(400).send({ error: 'invalid_request', issues: err.issues });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: (err as Error).message });
    }
    req.log.error(err);
    return reply.code(500).send({ error: 'internal_error' });
  });

  const requireUser = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.userId) return reply.code(401).send({ error: 'not_signed_in' });
  };
  /** The signed-in user's id; only valid after the requireUser pre-handler. */
  const uid = (req: FastifyRequest) => req.userId as string;

  const setSessionCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_DAYS * 24 * 3600,
    });

  // ------------------------------------------------------------------ routes
  app.get('/api/health', async (_req, reply) => {
    try {
      await sql`select 1`.execute(db);
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'database_unavailable' });
    }
  });

  // Errors from the app on a device (src/errors.ts in the web app). Kept for
  // the owner (admin.js errors); the app's role can add a report, never read one.
  const ClientErrorBody = z.object({
    kind: z.enum(['error', 'rejection', 'sync']),
    message: z.string().min(1).max(4000),
    stack: z.string().max(16000).optional(),
    url: z.string().max(1000).optional(),
    app_version: z.string().max(100).optional(),
  });
  app.post(
    '/api/client-errors',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const b = ClientErrorBody.parse(req.body);
      await sql`select core.report_client_error(${req.userId}::uuid, ${b.kind}, ${b.message},
                  ${b.stack ?? null}, ${b.url ?? null}, ${req.headers['user-agent'] ?? null},
                  ${b.app_version ?? null})`.execute(db);
      return reply.code(204).send();
    },
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const body = LoginBody.parse(req.body);
      const found = await sql<{ user_id: string; password_hash: string }>`
        select user_id, password_hash from core.auth_password_hash(${body.email})`.execute(db);
      const account = found.rows[0];
      // An unknown email still costs one hash check, so timing does not reveal
      // which addresses have accounts.
      const ok = await verifyPassword(
        account?.password_hash ?? (await dummyPasswordHash()),
        body.password,
      );
      if (!account || !ok) return reply.code(401).send({ error: 'invalid_credentials' });

      const session = newSessionToken();
      await sql`select core.session_create(${account.user_id}, ${session.hash},
                  ${SESSION_TTL}::interval, ${req.headers['user-agent'] ?? null})`.execute(db);
      setSessionCookie(reply, session.token);
      return { user: await currentUser(db, account.user_id) };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await sql`select core.session_delete(${tokenHash(token)})`.execute(db);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/api/me', { preHandler: requireUser }, async (req) => ({
    user: await currentUser(db, uid(req)),
  }));

  // Row-level security decides what this returns: the owner sees every
  // account, a member sees only themselves. No role check in application code.
  app.get('/api/users', { preHandler: requireUser }, async (req) => ({
    users: await withUser(db, uid(req), (tx) =>
      tx
        .selectFrom('core.app_user')
        .select(['id', 'email', 'display_name', 'role', 'disabled_at'])
        .orderBy('created_at')
        .execute(),
    ),
  }));

  registerSync(app, db, requireUser);
  registerRevisions(app, db, requireUser);
  registerLibrary(app, db, requireUser, embedder, config.storageDir ?? null);
  if (embedder && config.indexUploads !== false) {
    const stop = startIndexer(db, embedder, app.log);
    app.addHook('onClose', async () => stop());
  }
  registerCorrections(app, db, requireUser);
  registerAsk(app, db, requireUser, embedder, adapters);
  registerUsage(app, db, requireUser);
  registerSuggestions(app, db, requireUser, embedder);
  registerUploads(app, db, requireUser, config.storageDir ?? null);

  return app;
}

function currentUser(db: Db, userId: string) {
  return withUser(db, userId, (tx) =>
    tx
      .selectFrom('core.app_user')
      .select(['id', 'email', 'display_name', 'role'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow(),
  );
}
