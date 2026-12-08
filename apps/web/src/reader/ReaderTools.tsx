import { ALargeSmall, ChevronDown, Minus, Plus } from 'lucide-react';
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import { Menu } from '../Menu.tsx';
import type { useReadingMode } from './paging.ts';

/** Reading sizes, as a factor of the default; one is remembered per device. */
const SIZES = [0.85, 0.92, 1, 1.1, 1.22, 1.36, 1.5];
const DEFAULT = SIZES.indexOf(1);

export function useTextSize() {
  const [step, setStep] = useState(() => {
    const n = Number(localStorage.getItem('rlw:text-size'));
    return Number.isInteger(n) &&
      n >= 0 &&
      n < SIZES.length &&
      localStorage.getItem('rlw:text-size')
      ? n
      : DEFAULT;
  });
  const set = (n: number) => {
    const next = Math.max(0, Math.min(SIZES.length - 1, n));
    setStep(next);
    localStorage.setItem('rlw:text-size', String(next));
  };
  return { scale: SIZES[step] ?? 1, step, set };
}

/**
 * The "Aa" control: smaller, larger, back to the default; and pages or
 * scrolling. Stays open while adjusting.
 */
export function TextSizeMenu({
  size,
  reading,
}: {
  size: ReturnType<typeof useTextSize>;
  reading: ReturnType<typeof useReadingMode>;
}) {
  const { step, set } = size;
  return (
    <Menu
      label="Text size"
      className="text-size"
      buttonClassName="quiet icon-button"
      button={<ALargeSmall size={20} aria-hidden="true" />}
    >
      {() => (
        <>
          <div className="text-size-row">
            <button
              type="button"
              role="menuitem"
              className="quiet icon-button"
              aria-label="Smaller text"
              disabled={step === 0}
              onClick={() => set(step - 1)}
            >
              <Minus size={16} aria-hidden="true" />
            </button>
            <span className="text-size-steps" aria-hidden="true">
              {SIZES.map((s, i) => (
                <span key={s} className="size-step" data-on={i <= step || undefined} />
              ))}
            </span>
            <button
              type="button"
              role="menuitem"
              className="quiet icon-button"
              aria-label="Larger text"
              disabled={step === SIZES.length - 1}
              onClick={() => set(step + 1)}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              className="quiet text-size-reset"
              disabled={step === DEFAULT}
              onClick={() => set(DEFAULT)}
            >
              Reset
            </button>
            <span className="visually-hidden" role="status">
              Text size {Math.round((SIZES[step] ?? 1) * 100)}%
            </span>
          </div>
          <fieldset className="segmented reading-mode" aria-label="Reading">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={reading.mode === 'pages'}
              onClick={() => reading.set('pages')}
            >
              Pages
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={reading.mode === 'scroll'}
              onClick={() => reading.set('scroll')}
            >
              Scroll
            </button>
          </fieldset>
        </>
      )}
    </Menu>
  );
}

/**
 * A hairline that fills as the section is read. It follows the scroll
 * (down, or across the pages) directly, without re-rendering the text.
 */
export function ReadingProgress({
  root,
  across = false,
}: {
  root: HTMLElement | null;
  across?: boolean;
}) {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!root) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = across
        ? root.scrollWidth - root.clientWidth
        : root.scrollHeight - root.clientHeight;
      // Nothing to scroll: nothing to show.
      bar.current?.parentElement?.toggleAttribute('data-idle', max <= 4);
      const share = max > 4 ? (across ? root.scrollLeft : root.scrollTop) / max : 0;
      bar.current?.style.setProperty('--progress', String(Math.min(1, Math.max(0, share))));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    root.addEventListener('scroll', onScroll, { passive: true });
    const resize = new ResizeObserver(onScroll);
    resize.observe(root);
    return () => {
      root.removeEventListener('scroll', onScroll);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [root, across]);
  return (
    <div className="reader-progress" aria-hidden="true">
      <span ref={bar} />
    </div>
  );
}

/**
 * A native select that reads as plain text with a chevron, for the reader's
 * header: "KJV ⌄  ‹ John ⌄ 1 ⌄ ›". The select itself covers the text, so it
 * keeps the platform's own picker, keyboard handling and accessible name.
 */
export function GhostSelect({
  label,
  shown,
  className,
  ...props
}: { label: string; shown: ReactNode } & Omit<ComponentProps<'select'>, 'aria-label'>) {
  return (
    <span className={`ghost-select${className ? ` ${className}` : ''}`}>
      <span className="ghost-value" aria-hidden="true">
        {shown}
      </span>
      <ChevronDown size={14} aria-hidden="true" />
      <select aria-label={label} {...props} />
    </span>
  );
}
