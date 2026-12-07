/**
 * Page turning: the section's text laid out in screen-sized pages side by
 * side (CSS columns in a box that does not scroll by hand), turned with a
 * short slide. Two pages face each other on a wide screen, like an open book.
 *
 * Turning past the last page goes on to the next section, and back past the
 * first to the end of the previous one. Arrow keys, Page Up and Down, a tap
 * near either edge and a swipe all turn the page.
 */
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ReadingMode = 'pages' | 'scroll';
const MODE = 'rlw:reading-mode';

/** Pages by default; scrolling for those who choose it. One choice per device. */
export function useReadingMode() {
  const [mode, setMode] = useState<ReadingMode>(() =>
    localStorage.getItem(MODE) === 'scroll' ? 'scroll' : 'pages',
  );
  const set = (m: ReadingMode) => {
    setMode(m);
    localStorage.setItem(MODE, m);
  };
  return { mode, set };
}

/** Space between columns, and the width from which two pages face each other. */
const GAP = 64;
const SPREAD_FROM = 1100;
/** How much of either edge turns the page when tapped. */
const EDGE = 0.18;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The first passage showing in the box, by its position across (pages) or down (scroll). */
export function firstShown(box: HTMLElement, across: boolean): HTMLElement | undefined {
  const r = box.getBoundingClientRect();
  return [...box.querySelectorAll<HTMLElement>('[data-passage-id]')].find((el) => {
    const e = el.getBoundingClientRect();
    return across ? e.right > r.left + 8 && e.left < r.right : e.bottom > r.top + 8;
  });
}

export function usePaging({
  enabled,
  outer,
  flow,
  contentKey,
  ready,
  onPastEnd,
  onBeforeStart,
}: {
  enabled: boolean;
  /** The reader's frame: decides between one page and two facing pages. */
  outer: HTMLElement | null;
  /** The element the text flows in, in columns. */
  flow: HTMLElement | null;
  /** Changes when another section's text is shown. */
  contentKey: string;
  /** The section's text is there to lay out (not still loading). */
  ready: boolean;
  onPastEnd: () => void;
  onBeforeStart: () => void;
}) {
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(1);
  const step = useRef(1);
  const pageRef = useRef(0);
  const countRef = useRef(1);
  /** Going back into the previous section opens it at its last page. */
  const atEnd = useRef(false);

  const goTo = useCallback(
    (n: number, smooth = true) => {
      if (!flow) return;
      const p = Math.max(0, Math.min(countRef.current - 1, n));
      pageRef.current = p;
      setPage(p);
      flow.scrollTo({
        left: p * step.current,
        behavior: smooth && !reducedMotion() ? 'smooth' : 'auto',
      });
    },
    [flow],
  );

  /** Size the columns to the box and count the pages. */
  const layout = useCallback(() => {
    if (!enabled || !outer || !flow) return;
    outer.classList.toggle('spread', outer.clientWidth >= SPREAD_FROM);
    const w = flow.clientWidth;
    const spread = outer.classList.contains('spread');
    flow.style.setProperty('--col-w', `${spread ? (w - GAP) / 2 : w}px`);
    flow.style.setProperty('--col-gap', `${GAP}px`);
    step.current = w + GAP;
    const n = Math.max(1, Math.ceil((flow.scrollWidth + GAP - 2) / step.current));
    countRef.current = n;
    setCount(n);
  }, [enabled, outer, flow]);

  /** Show the page an element starts on. */
  const reveal = useCallback(
    (el: Element | null | undefined, smooth = false) => {
      if (!flow || !el) return;
      const left =
        el.getBoundingClientRect().left - flow.getBoundingClientRect().left + flow.scrollLeft;
      goTo(Math.floor((left + 4) / step.current), smooth);
    },
    [flow, goTo],
  );

  // A new section: lay it out, then open at its first page (or its last,
  // coming back from the next one). A jump to a passage reveals it after this.
  // biome-ignore lint/correctness/useExhaustiveDependencies: contentKey is the new section
  useLayoutEffect(() => {
    if (!enabled || !flow || !ready) return;
    layout();
    goTo(atEnd.current ? countRef.current - 1 : 0, false);
    atEnd.current = false;
  }, [enabled, flow, contentKey, ready, layout, goTo]);

  // A new size (window, text size, fonts loading): keep the same passage in view.
  useEffect(() => {
    if (!enabled || !outer || !flow) return;
    let frame = 0;
    const relayout = () => {
      frame = 0;
      const anchor = firstShown(flow, true);
      layout();
      reveal(anchor);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(relayout);
    };
    const observer = new ResizeObserver(soon);
    observer.observe(outer);
    observer.observe(flow);
    // The text size (a style on the pane) and the text itself change the
    // number of pages without resizing the box.
    const content = new MutationObserver(soon);
    if (outer.parentElement)
      content.observe(outer.parentElement, { attributes: true, attributeFilter: ['style'] });
    content.observe(flow, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(soon);
    return () => {
      observer.disconnect();
      content.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [enabled, outer, flow, layout, reveal]);

  const next = useCallback(() => {
    if (pageRef.current < countRef.current - 1) goTo(pageRef.current + 1);
    else onPastEnd();
  }, [goTo, onPastEnd]);
  const prev = useCallback(() => {
    if (pageRef.current > 0) goTo(pageRef.current - 1);
    else {
      atEnd.current = true;
      onBeforeStart();
    }
  }, [goTo, onBeforeStart]);

  // Keys turn pages, except while typing.
  useEffect(() => {
    if (!enabled || !flow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"], [role="menu"], dialog'))
        return;
      if (!flow.isConnected || flow.offsetParent === null) return;
      if (['ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey)) next();
      else if (['ArrowLeft', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey)) prev();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, flow, next, prev]);

  // A sideways swipe turns the page; a selection being made does not.
  useEffect(() => {
    if (!enabled || !flow) return;
    let start: { x: number; y: number } | null = null;
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
    };
    const up = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      start = null;
      const sel = document.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (dx < 0) next();
      else prev();
    };
    flow.addEventListener('touchstart', down, { passive: true });
    flow.addEventListener('touchend', up, { passive: true });
    return () => {
      flow.removeEventListener('touchstart', down);
      flow.removeEventListener('touchend', up);
    };
  }, [enabled, flow, next, prev]);

  /** A tap near either edge of the text turns the page. True when it did. */
  const tap = useCallback(
    (e: MouseEvent) => {
      if (!enabled || !flow) return false;
      const r = flow.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      if (x < EDGE) prev();
      else if (x > 1 - EDGE) next();
      else return false;
      return true;
    },
    [enabled, flow, next, prev],
  );

  return { page, count, next, prev, reveal, tap };
}
