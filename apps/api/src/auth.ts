import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

export const SESSION_COOKIE = 'rlw_session';
export const SESSION_TTL_DAYS = 30;
export const SESSION_TTL = `${SESSION_TTL_DAYS} days`;
export const MIN_PASSWORD_LENGTH = 12;

/** argon2id with the library's defaults (19 MiB, 2 passes: the OWASP baseline). */
export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummy: Promise<string> | undefined;
/** A real hash to verify against when the email is unknown, so timing doesn't reveal which emails exist. */
export function dummyPasswordHash(): Promise<string> {
  dummy ??= hash(`timing-equaliser-${randomBytes(16).toString('hex')}`);
  return dummy;
}

/** The cookie holds a random token; the database stores only its SHA-256. */
export function newSessionToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: tokenHash(token) };
}

export function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
