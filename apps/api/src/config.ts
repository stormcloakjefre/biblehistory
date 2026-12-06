import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.url(),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Set to "true" behind Caddy so client IPs (for rate limiting) come from X-Forwarded-For. */
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
});

export interface Config {
  databaseUrl: string;
  /** e.g. https://library.example.org — cookies and the CSRF origin check use it. */
  appOrigin: string;
  port: number;
  host: string;
  secureCookies: boolean;
  trustProxy: boolean;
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
  };
}
