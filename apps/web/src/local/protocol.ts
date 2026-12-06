/** Messages between the page and the local database worker. */
export type SqlValue = string | number | null | Uint8Array;
export interface Statement {
  sql: string;
  params?: SqlValue[];
}

export type Request =
  | { id: number; kind: 'open'; userId: string }
  | { id: number; kind: 'query'; stmt: Statement }
  /** Runs every statement in one transaction: all or nothing. */
  | { id: number; kind: 'batch'; stmts: Statement[] }
  | { id: number; kind: 'wipe' };

export type Response =
  | { id: number; ok: true; rows?: Record<string, SqlValue>[]; storage?: Storage }
  | { id: number; ok: false; error: string; code?: 'locked' };

/** Where this device's database lives. 'memory' means nothing survives a reload. */
export type Storage = 'opfs' | 'memory';
