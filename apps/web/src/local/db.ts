import type { Request, Response, SqlValue, Statement, Storage } from './protocol.ts';

export type { SqlValue, Statement, Storage };
export type Row = Record<string, SqlValue>;

export class LocalDbLockedError extends Error {
  constructor() {
    super('The library is open in another tab or window. Close it and reload this one.');
  }
}

type RequestBody = Request extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;

/** The page's handle on the local database worker. */
export class LocalDb {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private nextId = 1;
  private waiting = new Map<number, (r: Response) => void>();
  storage: Storage = 'memory';

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Response>) => {
      this.waiting.get(e.data.id)?.(e.data);
      this.waiting.delete(e.data.id);
    };
  }

  private call(body: RequestBody): Promise<Response & { ok: true }> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (r) => {
        if (r.ok) resolve(r);
        else reject(r.code === 'locked' ? new LocalDbLockedError() : new Error(r.error));
      });
      this.worker.postMessage({ ...body, id } as Request);
    });
  }

  async open(userId: string): Promise<Storage> {
    this.storage = (await this.call({ kind: 'open', userId })).storage ?? 'memory';
    return this.storage;
  }

  async query<T = Row>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return ((await this.call({ kind: 'query', stmt: { sql, params } })).rows ?? []) as T[];
  }

  /** Statements applied together in one transaction. */
  async batch(stmts: Statement[]): Promise<void> {
    await this.call({ kind: 'batch', stmts });
  }

  /** Deletes this account's local database (sign-out). */
  async wipe(): Promise<void> {
    await this.call({ kind: 'wipe' });
  }

  close() {
    this.worker.terminate();
  }
}
