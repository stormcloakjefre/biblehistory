import { fromBase64, toBase64 } from '@rlw/core';
import * as Y from 'yjs';
import { reportError } from '../errors.ts';
import type { DocumentMeta, Store } from '../local/store.ts';
import { isStudyTable } from '../local/study.ts';

export type SyncState =
  | 'idle' // everything on this device is on the server
  | 'syncing'
  | 'offline' // no connection; changes are kept on the device
  | 'signed-out' // the session ended; changes are kept until you sign in again
  | 'error';

export interface SyncStatus {
  state: SyncState;
  pending: number;
  lastSyncedAt: string | null;
  error?: string;
}

class Offline extends Error {}
class SignedOut extends Error {}

const CURSOR_KEY = 'pull_cursor';
const LAST_SYNC_KEY = 'last_synced_at';
const PERIODIC_MS = 30_000;
const AFTER_EDIT_MS = 1_500;

/**
 * Moves changes between this device and the server. Writing never waits for
 * it: the store saves locally first, and the engine catches up whenever it can.
 */
export class SyncEngine {
  status: SyncStatus = { state: 'idle', pending: 0, lastSyncedAt: null };
  private listeners = new Set<(s: SyncStatus) => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  private interval?: ReturnType<typeof setInterval>;
  private stopped = false;

  constructor(
    private store: Store,
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  subscribe(fn: (s: SyncStatus) => void) {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) fn(this.status);
  }

  async start() {
    this.status.lastSyncedAt = (await this.store.getKv(LAST_SYNC_KEY)) ?? null;
    this.store.onLocalChange = () => {
      void this.refreshPending();
      this.schedule(AFTER_EDIT_MS);
    };
    window.addEventListener('online', this.onWake);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.interval = setInterval(() => {
      if (document.visibilityState === 'visible') void this.syncNow();
    }, PERIODIC_MS);
    await this.refreshPending();
    void this.syncNow();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.interval);
    window.removeEventListener('online', this.onWake);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.store.onLocalChange = () => {};
  }

  private onWake = () => void this.syncNow();
  private onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      // The iPad may suspend the page at any moment: save first, then try to send.
      void this.store.flushBodies().then(() => this.syncNow());
    } else {
      void this.syncNow();
    }
  };

  schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), ms);
  }

  /** Runs a sync cycle; if one is already running, runs another right after it. */
  syncNow(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.cycle();
      } while (this.again && !this.stopped);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async cycle() {
    this.set({ state: 'syncing', error: undefined });
    try {
      await this.push();
      await this.pull();
      await this.syncBodies();
      const t = new Date().toISOString();
      await this.store.setKv(LAST_SYNC_KEY, t);
      this.set({ state: 'idle', lastSyncedAt: t });
    } catch (err) {
      if (err instanceof Offline) this.set({ state: 'offline' });
      else if (err instanceof SignedOut) this.set({ state: 'signed-out' });
      else {
        reportError('sync', err);
        this.set({ state: 'error', error: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      await this.refreshPending();
    }
  }

  private async refreshPending() {
    this.set({ pending: await this.store.pendingCount() });
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(path, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Offline();
    }
    if (res.status === 401) throw new SignedOut();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
    return (await res.json()) as T;
  }

  private async push() {
    for (;;) {
      const batch = await this.store.outbox();
      if (batch.length === 0) return;
      const { results } = await this.api<{
        results: {
          status: 'applied' | 'stale' | 'rejected';
          row?: Record<string, unknown>;
          error?: string;
        }[];
      }>('POST', '/api/sync/push', {
        mutations: batch.map((e) =>
          e.tbl === 'writing.document'
            ? { table: e.tbl, op: 'upsert', row: e.payload }
            : { table: e.tbl, op: e.payload.op, row: e.payload.row },
        ),
      });
      for (const [i, entry] of batch.entries()) {
        const r = results[i];
        if (r?.status === 'stale' && r.row) {
          if (entry.tbl === 'writing.document')
            await this.store.acceptServerMeta(
              r.row as unknown as DocumentMeta & { version: number },
              entry.seq,
            );
          else if (isStudyTable(entry.tbl))
            await this.store.study.acceptServerRow(entry.tbl, r.row, entry.seq);
        }
        if (r?.status === 'rejected') {
          console.warn('sync: change refused by the server', entry, r.error);
          // The table and the server's reason only: never the change itself.
          reportError('sync', `change to ${entry.tbl} refused: ${String(r.error)}`);
        }
      }
      await this.store.removeOutbox(batch.map((e) => e.seq));
      this.store.emit();
    }
  }

  private async pull() {
    let cursor = (await this.store.getKv(CURSOR_KEY)) ?? '0';
    for (;;) {
      const page = await this.api<{
        cursor: string;
        more: boolean;
        changes: { table: string; id: string; row: Record<string, unknown> | null }[];
      }>('GET', `/api/sync/pull?cursor=${encodeURIComponent(cursor)}`);
      for (const c of page.changes) {
        if (c.table === 'writing.document') {
          if (c.row)
            await this.store.applyServerDocument(
              c.row as unknown as DocumentMeta & { version: number },
            );
          else await this.store.removeDocument(c.id);
        } else if (isStudyTable(c.table)) {
          if (c.row) await this.store.study.applyServerRow(c.table, c.row);
          else await this.store.study.removeServerRow(c.table, c.id);
        }
      }
      cursor = page.cursor;
      await this.store.setKv(CURSOR_KEY, cursor);
      if (page.changes.length > 0) this.store.emit();
      if (!page.more) return;
    }
  }

  private async syncBodies() {
    for (const { id, dirty } of await this.store.bodiesToSync()) {
      const doc = await this.store.bodyForSync(id);
      const sv = Y.encodeStateVector(doc);
      const update = dirty > 0 ? Y.encodeStateAsUpdate(doc) : undefined;
      let res: { update: string; version: number };
      try {
        res = await this.api('POST', `/api/docs/${id}/sync`, {
          sv: toBase64(sv),
          ...(update ? { update: toBase64(update) } : {}),
        });
      } catch (err) {
        if (err instanceof Error && / 404$/.test(err.message)) continue; // not on the server (yet)
        throw err;
      }
      await this.store.bodySynced(id, doc, fromBase64(res.update), dirty, res.version);
    }
  }
}
