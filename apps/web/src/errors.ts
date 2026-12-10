/**
 * Reports unexpected errors on this device to the server (POST
 * /api/client-errors), where the owner can read them (admin.js errors). Sync
 * and offline problems otherwise happen where nobody sees them.
 *
 * What is sent: the error's message and stack, the page's path, and the
 * build. Never the text of documents or notes. Reports made offline wait in
 * localStorage (at most a few) and go when the connection returns.
 */
declare const __APP_BUILD__: string;

type Kind = 'error' | 'rejection' | 'sync';
interface Report {
  kind: Kind;
  message: string;
  stack?: string;
  url?: string;
  app_version?: string;
}

const QUEUE_KEY = 'rlw.error-queue';
const MAX_QUEUED = 10;
/** One report per distinct message per page load. */
const sent = new Set<string>();

function queued(): Report[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as Report[];
  } catch {
    return [];
  }
}
function setQueued(list: Report[]) {
  try {
    if (list.length === 0) localStorage.removeItem(QUEUE_KEY);
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-MAX_QUEUED)));
  } catch {
    // Storage full or unavailable: the report is dropped.
  }
}

async function post(r: Report): Promise<boolean> {
  try {
    const res = await fetch('/api/client-errors', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(r),
      keepalive: true,
    });
    // Refused (too many, or malformed): do not keep it either.
    return res.ok || (res.status >= 400 && res.status < 500);
  } catch {
    return false;
  }
}

async function flush() {
  const list = queued();
  if (list.length === 0 || !navigator.onLine) return;
  const left: Report[] = [];
  for (const r of list) if (!(await post(r))) left.push(r);
  setQueued(left);
}

/** Report an error once per page load (and per message). */
export function reportError(kind: Kind, err: unknown) {
  const message =
    err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? 'unknown error');
  if (sent.has(message) || sent.size > 50) return;
  sent.add(message);
  const r: Report = {
    kind,
    message: message.slice(0, 4000),
    stack: err instanceof Error && err.stack ? err.stack.slice(0, 16000) : undefined,
    url: location.pathname,
    app_version: typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : undefined,
  };
  void post(r).then((ok) => {
    if (!ok) setQueued([...queued(), r]);
  });
}

/** Listen for uncaught errors; send any reports kept from an earlier, offline session. */
export function installErrorReporting() {
  window.addEventListener('error', (e) => {
    // A failed script or image load has no error object: not worth a report.
    if (e.error) reportError('error', e.error);
  });
  window.addEventListener('unhandledrejection', (e) => reportError('rejection', e.reason));
  window.addEventListener('online', () => void flush());
  void flush();
}
