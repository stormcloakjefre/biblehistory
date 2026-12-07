/**
 * Preaching mode (milestone 1.5c, §2.6): the document full screen, read-only,
 * in large text, for preaching from the iPad.
 *
 *   - Tap the lower part of the screen for the next screenful, the upper part
 *     to go back, or scroll normally. A page turner or foot pedal works too:
 *     they send arrow, page or space keys.
 *   - Tap the top edge for the controls: exit, text size, line spacing,
 *     margins, theme, a jump-to-heading outline, and an optional clock or
 *     elapsed time (off by default).
 *   - The screen is kept awake while presenting (Screen Wake Lock), where the
 *     browser allows it.
 *   - It reads the document already on this device, so it needs no network,
 *     and reopening returns to where you were.
 */
import Collaboration from '@tiptap/extension-collaboration';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Y from 'yjs';
import { AiTextMark } from './aiMark.ts';
import { CitationNode } from './citationNode.ts';
import { DocLinkNode } from './docLinks.ts';

type Theme = 'light' | 'dark' | 'warm';
interface Settings {
  size: number;
  spacing: number;
  margin: number;
  theme: Theme;
  clock: boolean;
  timer: boolean;
}
const DEFAULTS: Settings = {
  size: 30,
  spacing: 1.55,
  margin: 8,
  theme: 'light',
  clock: false,
  timer: false,
};
const SETTINGS_KEY = 'rlw:present';
const posKey = (id: string) => `rlw:present:pos:${id}`;

/** Remembered per device: an iPad pulpit and a laptop want different sizes. */
function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Which part of the screen a tap was in: the top edge, the upper part or the lower part. */
export function tapZone(y: number, height: number): 'controls' | 'back' | 'forward' {
  if (y < Math.min(72, height * 0.1)) return 'controls';
  return y < height * 0.4 ? 'back' : 'forward';
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
  released: boolean;
}

function useWakeLock(): 'on' | 'unsupported' | 'refused' {
  const [state, setState] = useState<'on' | 'unsupported' | 'refused'>('on');
  useEffect(() => {
    const wl = (
      navigator as Navigator & {
        wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
      }
    ).wakeLock;
    if (!wl) {
      setState('unsupported');
      return;
    }
    let lock: WakeLockSentinelLike | null = null;
    let alive = true;
    const take = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        lock = await wl.request('screen');
        if (!alive) void lock.release();
        else setState('on');
      } catch {
        setState('refused');
      }
    };
    // The browser drops the lock when the app is hidden; take it again on return.
    const onVisible = () => void take();
    void take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, []);
  return state;
}

function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

export function Present({
  doc,
  docId,
  title,
  onExit,
}: {
  doc: Y.Doc;
  docId: string;
  title: string;
  onExit: () => void;
}) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [controls, setControls] = useState(false);
  const [outline, setOutline] = useState<{ text: string; level: number; el: HTMLElement }[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const started = useRef(Date.now());
  const wake = useWakeLock();
  const now = useNow(settings.clock || settings.timer);

  const editor = useEditor(
    {
      editable: false,
      extensions: [
        StarterKit.configure({ undoRedo: false }),
        CitationNode,
        DocLinkNode,
        AiTextMark,
        Collaboration.configure({ document: doc }),
      ],
      editorProps: { attributes: { class: 'present-text' } },
    },
    [doc],
  );

  const set = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  };

  // Full screen where the browser offers it (a Home Screen app already is).
  useEffect(() => {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    return () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  // Back to where you were, once the text is laid out.
  useEffect(() => {
    if (!editor) return;
    const el = scroller.current;
    const saved = Number(localStorage.getItem(posKey(docId)));
    const t = setTimeout(() => {
      if (el && saved > 0) el.scrollTop = saved * el.scrollHeight;
      setOutline(
        [...(el?.querySelectorAll<HTMLElement>('h1, h2, h3') ?? [])].map((h) => ({
          text: h.textContent ?? '',
          level: Number(h.tagName[1]),
          el: h,
        })),
      );
    }, 50);
    return () => clearTimeout(t);
  }, [editor, docId]);

  const savePos = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onScroll = () => {
    clearTimeout(savePos.current);
    savePos.current = setTimeout(() => {
      const el = scroller.current;
      if (el) localStorage.setItem(posKey(docId), String(el.scrollTop / el.scrollHeight));
    }, 300);
  };

  /** One screenful, keeping two lines of the last one in view. */
  const page = useCallback(
    (dir: 1 | -1) => {
      const el = scroller.current;
      if (!el) return;
      const line = settings.size * settings.spacing;
      el.scrollBy({ top: dir * Math.max(line, el.clientHeight - 2 * line), behavior: 'smooth' });
    },
    [settings.size, settings.spacing],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
      if (['ArrowDown', 'ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) page(1);
      else if (['ArrowUp', 'ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) page(-1);
      else if (e.key === 'Home') scroller.current?.scrollTo({ top: 0 });
      else if (e.key === 'End') scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
      else if (e.key === 'Escape') {
        if (controls) setControls(false);
        else onExit();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, controls, onExit]);

  const onTap = (e: React.MouseEvent<HTMLDivElement>) => {
    // A tap, not the end of a scroll or a text selection.
    if (window.getSelection()?.toString()) return;
    const box = e.currentTarget.getBoundingClientRect();
    const zone = tapZone(e.clientY - box.top, box.height);
    if (controls) return setControls(false);
    if (zone === 'controls') setControls(true);
    else page(zone === 'forward' ? 1 : -1);
  };

  const elapsed = Math.max(0, Math.floor((now - started.current) / 1000));
  const fmtElapsed = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
  const clock = new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return createPortal(
    <div
      className={`present theme-${settings.theme}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Presenting ${title || 'Untitled'}`}
      style={
        {
          '--present-size': `${settings.size}px`,
          '--present-spacing': settings.spacing,
          '--present-margin': `${settings.margin}vw`,
        } as React.CSSProperties
      }
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: page keys are handled for the whole window */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: taps turn pages; keys do the same */}
      <div className="present-scroll" ref={scroller} onScroll={onScroll} onClick={onTap}>
        <h1 className="present-title">{title}</h1>
        <EditorContent editor={editor} />
        <div className="present-end muted">End</div>
      </div>

      {(settings.clock || settings.timer) && !controls && (
        <div className="present-corner" aria-hidden="true">
          {settings.clock && <span>{clock}</span>}
          {settings.timer && <span>{fmtElapsed}</span>}
        </div>
      )}

      {controls && (
        <div className="present-controls" role="toolbar" aria-label="Preaching controls">
          <div className="present-row">
            <button type="button" onClick={onExit}>
              Exit
            </button>
            <span className="spacer" />
            <fieldset className="present-group" aria-label="Text size">
              <button
                type="button"
                aria-label="Smaller text"
                onClick={() => set({ size: clamp(settings.size - 2, 16, 72) })}
              >
                A−
              </button>
              <span className="present-value">{settings.size}</span>
              <button
                type="button"
                aria-label="Larger text"
                onClick={() => set({ size: clamp(settings.size + 2, 16, 72) })}
              >
                A+
              </button>
            </fieldset>
            <label>
              Spacing{' '}
              <select
                value={settings.spacing}
                onChange={(e) => set({ spacing: Number(e.target.value) })}
              >
                <option value={1.3}>Tight</option>
                <option value={1.55}>Normal</option>
                <option value={1.8}>Wide</option>
                <option value={2.1}>Widest</option>
              </select>
            </label>
            <label>
              Margins{' '}
              <select
                value={settings.margin}
                onChange={(e) => set({ margin: Number(e.target.value) })}
              >
                <option value={3}>Narrow</option>
                <option value={8}>Normal</option>
                <option value={15}>Wide</option>
              </select>
            </label>
            <fieldset className="present-group" aria-label="Theme">
              {(['light', 'warm', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={settings.theme === t}
                  className={`swatch-${t}`}
                  onClick={() => set({ theme: t })}
                >
                  {t[0]?.toUpperCase() + t.slice(1)}
                </button>
              ))}
            </fieldset>
            <label>
              <input
                type="checkbox"
                checked={settings.clock}
                onChange={(e) => set({ clock: e.target.checked })}
              />{' '}
              Clock
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.timer}
                onChange={(e) => set({ timer: e.target.checked })}
              />{' '}
              Timer
            </label>
          </div>
          {outline.length > 0 && (
            <nav className="present-outline" aria-label="Outline">
              {outline.map((h, i) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: headings of a fixed text
                  key={i}
                  type="button"
                  className={`quiet level-${h.level}`}
                  onClick={() => {
                    h.el.scrollIntoView({ block: 'start' });
                    setControls(false);
                  }}
                >
                  {h.text || '(heading)'}
                </button>
              ))}
            </nav>
          )}
          <p className="small present-hint">
            Tap the lower part of the screen to go on, the upper part to go back, the top edge for
            these controls. A page turner or pedal works too.{' '}
            {wake === 'on'
              ? 'The screen is kept awake.'
              : 'This browser cannot keep the screen awake: before a service, set Auto-Lock to Never (Settings → Display & Brightness).'}
          </p>
        </div>
      )}
    </div>,
    document.body,
  );
}
