import { useSyncExternalStore } from 'react';

/**
 * The reader's tool panels. They share one place in the reader, so at most one
 * is open; the sidebar, the phone's bottom bar and the reader itself all open
 * them through here.
 */
export type ReaderPanel = 'library' | 'ask' | 'marks' | 'downloads' | 'elsewhere' | 'shelf';

let current: ReaderPanel | null = null;
const listeners = new Set<() => void>();
const openers = new Set<(p: ReaderPanel) => void>();

export function setPanel(next: ReaderPanel | null) {
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
  if (next) for (const o of openers) o(next);
}

/** Opens the panel, or closes it if it is already open. */
export function togglePanel(p: ReaderPanel) {
  setPanel(current === p ? null : p);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useReaderPanel(): ReaderPanel | null {
  return useSyncExternalStore(subscribe, () => current);
}

/** Called when a panel opens, so the workspace can bring the reader into view. */
export function onPanelOpened(handler: (p: ReaderPanel) => void): () => void {
  openers.add(handler);
  return () => openers.delete(handler);
}
