import { CircleCheck, CloudOff, CloudUpload, LogIn, RefreshCw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { login } from './api.ts';
import { useSession, useSyncStatus } from './session.ts';

function ago(iso: string | null) {
  if (!iso) return 'not yet';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(iso).toLocaleString();
}

/** Where your work is: on this device only, on its way, or safely on the server. */
export function SyncBadge() {
  const status = useSyncStatus();
  const { sync, user } = useSession();
  const [reauth, setReauth] = useState(false);
  const [wrong, setWrong] = useState(false);
  const waiting = status.pending > 0 ? ` · ${status.pending} waiting` : '';

  const label = {
    idle: status.pending > 0 ? `Saved on this device${waiting}` : 'All changes synced',
    syncing: `Syncing…${waiting}`,
    offline: `Offline · saved on this device${waiting}`,
    'signed-out': `Signed out · saved on this device${waiting}`,
    error: `Sync problem · saved on this device${waiting}`,
  }[status.state];
  // A shape for each state as well as a colour, so it reads without colour too.
  const Icon = {
    idle: status.pending > 0 ? CloudUpload : CircleCheck,
    syncing: RefreshCw,
    offline: CloudOff,
    'signed-out': LogIn,
    error: TriangleAlert,
  }[status.state];

  return (
    <span className="sync" data-state={status.state}>
      <button
        type="button"
        className="quiet sync-badge"
        title={`Last synced: ${ago(status.lastSyncedAt)}${status.error ? `\n${status.error}` : ''}`}
        onClick={() => (status.state === 'signed-out' ? setReauth(true) : void sync.syncNow())}
      >
        <Icon className="dot" size={15} aria-hidden="true" />
        {label}
      </button>
      {reauth && (
        <form
          className="reauth"
          onSubmit={async (e) => {
            e.preventDefault();
            const pw = new FormData(e.currentTarget).get('password');
            try {
              await login(user.email, String(pw));
              setReauth(false);
              setWrong(false);
              void sync.syncNow();
            } catch {
              setWrong(true);
            }
          }}
        >
          <input
            name="password"
            type="password"
            placeholder="Password"
            autoComplete="current-password"
            required
          />
          <button type="submit">Sign in again</button>
          {wrong && (
            <span className="reauth-error" role="alert">
              That password did not work.
            </span>
          )}
        </form>
      )}
    </span>
  );
}
