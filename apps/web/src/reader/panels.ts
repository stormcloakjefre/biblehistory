import { useSyncExternalStore } from 'react';

/**
 * The reader's tool panels. They share one place in the reader, so at most one
 * is open; the sidebar, the phone's bottom bar and the reader itself all open
 * them through here.
 */
export type ReaderPanel =
  | 'library'
  | 'guide'
  | 'word'
  | 'ask'
  | 'marks'
  | 'downloads'
  | 'elsewhere'
  | 'shelf'
  | 'timeline';

let current: ReaderPanel | null = null;
const listeners = new Set<() => void>();
const openers = new Set<(p: ReaderPanel) => void>();

export function setPanel(next: ReaderPanel | null) {
  if (next !== current) {
    current = next;
    for (const l of listeners) l();
  }
  // Asking again for the open panel still brings the reader into view.
  if (next) for (const o of openers) o(next);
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

/**
 * The passage the Passage Guide is about ('John.3.16', 'John.3.16-18'), set
 * when it is opened for a selection; null means the verse the reader is at.
 */
let guideRef: string | null = null;
const guideListeners = new Set<() => void>();

function setGuideRef(ref: string | null) {
  if (ref === guideRef) return;
  guideRef = ref;
  for (const l of guideListeners) l();
}

/** Open the Passage Guide for a passage, or (null) for the verse the reader is at. */
export function openGuide(ref: string | null) {
  setGuideRef(ref);
  setPanel('guide');
}

/** Keep the guide on this passage while the reader goes elsewhere (to a commentary it lists). */
export const pinGuideRef = (ref: string) => setGuideRef(ref);

/** The guide was closed: next time it opens where the reader is. */
export const forgetGuideRef = () => setGuideRef(null);

export function useGuideRef(): string | null {
  return useSyncExternalStore(
    (l) => {
      guideListeners.add(l);
      return () => guideListeners.delete(l);
    },
    () => guideRef,
  );
}

/** The Strong's number the word study is about ('G3056'). */
let wordStrong: string | null = null;
const wordListeners = new Set<() => void>();

/** Open the word study for a Strong's number. */
export function openWord(strong: string) {
  if (strong !== wordStrong) {
    wordStrong = strong;
    for (const l of wordListeners) l();
  }
  setPanel('word');
}

export function useWordStrong(): string | null {
  return useSyncExternalStore(
    (l) => {
      wordListeners.add(l);
      return () => wordListeners.delete(l);
    },
    () => wordStrong,
  );
}

/** The person or event the timeline goes to when it opens ('augustine'). */
let timelineFocus: string | null = null;
const timelineListeners = new Set<() => void>();

/** Open the timeline, at a person or event or (null) where it was. */
export function openTimeline(focus: string | null) {
  if (focus !== timelineFocus) {
    timelineFocus = focus;
    for (const l of timelineListeners) l();
  }
  setPanel('timeline');
}

export function useTimelineFocus(): string | null {
  return useSyncExternalStore(
    (l) => {
      timelineListeners.add(l);
      return () => timelineListeners.delete(l);
    },
    () => timelineFocus,
  );
}
