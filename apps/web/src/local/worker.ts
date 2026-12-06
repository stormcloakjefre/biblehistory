/// <reference lib="webworker" />
/**
 * The local database runs in a worker: SQLite compiled to WebAssembly, stored
 * in the browser's origin-private file system (OPFS) through the "SAH pool"
 * VFS, which needs no special server headers. One database file per account.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { Request, Response, SqlValue, Statement, Storage } from './protocol.ts';
import { LOCAL_SCHEMA } from './schema.ts';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Database = InstanceType<Sqlite3['oo1']['DB']>;
type Pool = Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>>;

let sqlite3: Sqlite3 | undefined;
let pool: Pool | undefined;
let db: Database | undefined;
let filename = '';

async function open(userId: string): Promise<Storage> {
  sqlite3 ??= await sqlite3InitModule();
  db?.close();
  filename = `/rlw-${userId}.sqlite3`;
  let storage: Storage = 'memory';
  try {
    pool ??= await sqlite3.installOpfsSAHPoolVfs({ name: 'rlw', directory: '/rlw' });
    db = new pool.OpfsSAHPoolDb(filename);
    storage = 'opfs';
  } catch (err) {
    // Another tab holds the database files: refuse rather than fork the data.
    if (String(err).match(/NoModificationAllowedError|access handle|locked/i))
      throw new LockedError();
    db = new sqlite3.oo1.DB(':memory:', 'c');
  }
  db.exec('pragma foreign_keys = on; pragma journal_mode = delete;');
  migrate(db);
  return storage;
}

function migrate(d: Database) {
  const current = Number(d.selectValue('pragma user_version') ?? 0);
  for (let v = current; v < LOCAL_SCHEMA.length; v++) {
    d.transaction(() => {
      d.exec(LOCAL_SCHEMA[v] as string);
      d.exec(`pragma user_version = ${v + 1}`);
    });
  }
}

class LockedError extends Error {}

function run(stmt: Statement): Record<string, SqlValue>[] {
  if (!db) throw new Error('database not open');
  return db.exec({
    sql: stmt.sql,
    bind: stmt.params ?? [],
    rowMode: 'object',
    returnValue: 'resultRows',
  }) as Record<string, SqlValue>[];
}

self.onmessage = async (e: MessageEvent<Request>) => {
  const req = e.data;
  let res: Response;
  try {
    switch (req.kind) {
      case 'open':
        res = { id: req.id, ok: true, storage: await open(req.userId) };
        break;
      case 'query':
        res = { id: req.id, ok: true, rows: run(req.stmt) };
        break;
      case 'batch': {
        const d = db;
        if (!d) throw new Error('database not open');
        const rows: Record<string, SqlValue>[] = [];
        d.transaction(() => {
          for (const s of req.stmts) rows.push(...run(s));
        });
        res = { id: req.id, ok: true, rows };
        break;
      }
      case 'wipe':
        db?.close();
        db = undefined;
        if (pool && filename) pool.unlink(filename);
        res = { id: req.id, ok: true };
        break;
    }
  } catch (err) {
    res =
      err instanceof LockedError
        ? { id: req.id, ok: false, error: 'locked', code: 'locked' }
        : { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(res);
};
