import { useEffect, useRef, useState } from 'react';
import { useSession } from './session.ts';

type Result = { ok: boolean | null; detail: string };

function installed(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * The early iPad check (milestone 1.0b): can this device keep the library
 * offline, and keep the screen awake while preaching?
 */
export function DeviceCheck({ onClose }: { onClose: () => void }) {
  const { db } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [usage, setUsage] = useState('');
  const [offlineReady, setOfflineReady] = useState<boolean | null>(null);
  const [wake, setWake] = useState<Result>({
    ok: 'wakeLock' in navigator ? null : false,
    detail:
      'wakeLock' in navigator ? 'Not tested yet.' : 'This browser cannot keep the screen awake.',
  });
  const lock = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    void navigator.storage?.persisted?.().then(setPersisted);
    void navigator.storage?.estimate?.().then((e) => {
      if (e.usage !== undefined) setUsage(`${(e.usage / 1e6).toFixed(1)} MB used`);
    });
    void navigator.serviceWorker
      ?.getRegistration()
      .then((r) => setOfflineReady(Boolean(r?.active)));
    return () => {
      void lock.current?.release();
    };
  }, []);

  async function testWakeLock() {
    try {
      lock.current = await navigator.wakeLock.request('screen');
      setWake({
        ok: true,
        detail: 'Screen is being kept awake. It will be released when you close this.',
      });
      lock.current.addEventListener('release', () =>
        setWake((w) => (w.ok ? { ok: true, detail: 'Works. (Released.)' } : w)),
      );
    } catch (err) {
      setWake({
        ok: false,
        detail: `Refused: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  const rows: [string, Result, React.ReactNode?][] = [
    [
      'Installed as an app',
      installed()
        ? { ok: true, detail: 'Opened from the Home Screen / as an installed app.' }
        : {
            ok: false,
            detail:
              'Running in a browser tab. On iPad: Share → Add to Home Screen, then open it from there. Safari may clear the storage of websites unused for weeks, but not of Home Screen apps.',
          },
    ],
    [
      'Library stored on this device',
      db.storage === 'opfs'
        ? { ok: true, detail: `Saved in the device's private storage. ${usage}` }
        : {
            ok: false,
            detail: 'Only in memory: changes are lost when the page closes, unless synced.',
          },
    ],
    [
      'Protected from clean-up',
      persisted === null
        ? { ok: null, detail: 'Unknown.' }
        : persisted
          ? { ok: true, detail: 'The browser will not evict it under storage pressure.' }
          : {
              ok: false,
              detail: 'Not yet granted. Installing to the Home Screen usually grants it.',
            },
      !persisted && (
        <button
          type="button"
          className="quiet"
          onClick={() => void navigator.storage?.persist?.().then(setPersisted)}
        >
          Ask again
        </button>
      ),
    ],
    [
      'Opens without a connection',
      offlineReady === null
        ? { ok: null, detail: 'Checking…' }
        : offlineReady
          ? { ok: true, detail: 'The app is cached and opens offline.' }
          : { ok: false, detail: 'Not cached yet. Reload once while online.' },
    ],
    [
      'Keep the screen awake (preaching)',
      wake,
      wake.ok !== false && (
        <button type="button" className="quiet" onClick={() => void testWakeLock()}>
          Test
        </button>
      ),
    ],
  ];

  return (
    <dialog ref={dialog} className="device-check" onClose={onClose}>
      <h2>Storage &amp; offline</h2>
      <ul>
        {rows.map(([name, r, action]) => (
          <li key={name} data-ok={String(r.ok)}>
            <span className="mark" aria-hidden="true">
              {r.ok === true ? '✓' : r.ok === false ? '!' : '…'}
            </span>
            <div>
              <strong>{name}</strong>
              <p className="muted">{r.detail}</p>
            </div>
            {action || null}
          </li>
        ))}
      </ul>
      <form method="dialog">
        <button type="submit">Close</button>
      </form>
    </dialog>
  );
}
