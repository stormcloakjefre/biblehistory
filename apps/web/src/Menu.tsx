import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

/**
 * A button that opens a short list of actions. Closes on a click outside, on
 * Tab, on Escape and after an item is chosen; after Escape or a choice, focus
 * goes back to the button unless the action moved it somewhere. The arrow
 * keys move between items.
 */
export function Menu({
  label,
  button,
  className,
  buttonClassName = 'quiet',
  align = 'end',
  placement = 'below',
  children,
}: {
  /** The button's accessible name. */
  label: string;
  /** What the button shows. */
  button: ReactNode;
  className?: string;
  buttonClassName?: string;
  align?: 'start' | 'end';
  placement?: 'below' | 'above';
  /** The items; each gets `close` to call once it has acted. */
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    list.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  /** After an item acts: back to the button, unless the action took focus (a dialog, an editor). */
  const done = () => {
    setOpen(false);
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body || root.current?.contains(at)) trigger.current?.focus();
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const items = [
      ...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
    ];
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div ref={root} className={`menu ${className ?? ''}`} data-open={open || undefined}>
      <button
        ref={trigger}
        type="button"
        className={buttonClassName}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          className={`menu-list menu-${align} menu-${placement}`}
          onKeyDown={onKeyDown}
        >
          {children(done)}
        </div>
      )}
    </div>
  );
}

/** One action in a menu. */
export function MenuItem({
  icon,
  children,
  hint,
  danger,
  onSelect,
}: {
  icon?: ReactNode;
  children: ReactNode;
  hint?: string;
  danger?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item${danger ? ' danger' : ''}`}
      onClick={onSelect}
    >
      {icon && <span className="menu-icon">{icon}</span>}
      <span className="menu-text">
        {children}
        {hint && <small>{hint}</small>}
      </span>
    </button>
  );
}
