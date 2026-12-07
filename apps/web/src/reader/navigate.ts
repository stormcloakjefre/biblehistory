/**
 * Opening a place in the reader from elsewhere (a citation in the writing
 * pane): the reader goes there and flashes the passage, without touching the
 * editor's cursor or scroll (architecture §6.5).
 */
export interface ReaderTarget {
  editionId: string;
  sectionId: string | null;
  passageId: string | null;
}

const bus = new EventTarget();

export function openInReader(target: ReaderTarget) {
  bus.dispatchEvent(new CustomEvent<ReaderTarget>('open', { detail: target }));
}

export function onOpenInReader(handler: (t: ReaderTarget) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<ReaderTarget>).detail);
  bus.addEventListener('open', listener);
  return () => bus.removeEventListener('open', listener);
}
