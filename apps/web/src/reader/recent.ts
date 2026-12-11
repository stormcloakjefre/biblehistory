import { useSyncExternalStore } from 'react';

/**
 * The books read lately and the books pinned, kept on this device. The
 * library shows both above its shelves, so a book in progress is one click
 * away; where in the book the reader was is kept with the place (ReaderPane).
 */
export interface Recent {
  /** Edition id. */
  id: string;
  /** The section last read, and its name as the contents show it. */
  section: string;
  label: string;
  /** How far through the book that section is, 0 to 1. */
  progress: number;
  /** When it was last read, ms since 1970. */
  at: number;
}

const RECENT = 'rlw.reader.recent';
const PINS = 'rlw.reader.pins';
/** As many as fit on one shelf row on a wide screen. */
const KEEP = 8;

const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: unknown }>();

function read<T>(key: string, fallback: T): T {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {}
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.value as T;
  let value: T = fallback;
  try {
    if (raw) value = JSON.parse(raw) as T;
  } catch {}
  cache.set(key, { raw, value });
  return value;
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  // Another tab reading or pinning.
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENT || e.key === PINS) l();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
}

const NONE: Recent[] = [];
const NO_PINS: string[] = [];
export const recentList = () => read(RECENT, NONE);
export const pinList = () => read(PINS, NO_PINS);

/** Note that a book is being read at this section. */
export function noteReading(entry: Omit<Recent, 'at'>) {
  const list = recentList();
  const prev = list[0];
  // Same book, same section: nothing to change (keeps re-renders cheap).
  if (prev && prev.id === entry.id && prev.section === entry.section) return;
  write(
    RECENT,
    [{ ...entry, at: Date.now() }, ...list.filter((r) => r.id !== entry.id)].slice(0, KEEP),
  );
}

export function forgetReading(id: string) {
  write(
    RECENT,
    recentList().filter((r) => r.id !== id),
  );
}

export function togglePin(id: string) {
  const pins = pinList();
  write(PINS, pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id]);
}

export const useRecent = () => useSyncExternalStore(subscribe, recentList, recentList);
export const usePins = () => useSyncExternalStore(subscribe, pinList, pinList);
