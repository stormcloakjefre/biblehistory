import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { User } from './api.ts';
import { LocalDb } from './local/db.ts';
import { Store } from './local/store.ts';
import { SyncEngine, type SyncStatus } from './sync/engine.ts';

/** One signed-in account on this device: its local database, store and sync engine. */
export interface Session {
  user: User;
  db: LocalDb;
  store: Store;
  sync: SyncEngine;
}

const LAST_USER_KEY = 'rlw:lastUser';

/** The account last used on this device, so the app can open without a connection. */
export function rememberedUser(): User | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER_KEY) ?? 'null') as User | null;
  } catch {
    return null;
  }
}

export async function openSession(user: User): Promise<Session> {
  localStorage.setItem(LAST_USER_KEY, JSON.stringify(user));
  const db = new LocalDb();
  try {
    await db.open(user.id);
  } catch (err) {
    db.close();
    throw err;
  }
  // Ask the browser not to evict the library under storage pressure.
  void navigator.storage?.persist?.();
  const store = new Store(db, user.id);
  const sync = new SyncEngine(store);
  await sync.start();
  return { user, db, store, sync };
}

/** Removes this account's data from the device. The server copy is untouched. */
export async function closeSession(session: Session, { wipe }: { wipe: boolean }) {
  await session.store.flushBodies();
  session.sync.stop();
  if (wipe) {
    await session.db.wipe();
    localStorage.removeItem(LAST_USER_KEY);
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('rlw:')) localStorage.removeItem(key);
    }
  }
  session.db.close();
}

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside a session');
  return s;
}

export function useSyncStatus(): SyncStatus {
  const { sync } = useSession();
  const [status, setStatus] = useState(sync.status);
  useEffect(() => {
    const unsubscribe = sync.subscribe(setStatus);
    return () => {
      unsubscribe();
    };
  }, [sync]);
  return status;
}

/** Re-runs `load` whenever the local store changes. */
export function useStoreQuery<T>(load: () => Promise<T>, deps: unknown[]): T | undefined {
  const { store } = useSession();
  const [value, setValue] = useState<T>();
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    let alive = true;
    const run = () =>
      void loader.current().then((v) => {
        if (alive) setValue(v);
      });
    run();
    const unsubscribe = store.subscribe(run);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [store, ...deps]);
  return value;
}
