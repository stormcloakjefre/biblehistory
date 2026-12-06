import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchMe, logout, NetworkError, type User } from './api.ts';
import { Login } from './Login.tsx';
import { LocalDbLockedError } from './local/db.ts';
import {
  closeSession,
  openSession,
  rememberedUser,
  type Session,
  SessionContext,
} from './session.ts';
import { Workspace } from './Workspace.tsx';

type State =
  | { kind: 'loading' }
  | { kind: 'message'; text: string }
  | { kind: 'signedOut' }
  | { kind: 'ready'; session: Session; offline: boolean };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const sessionRef = useRef<Session | null>(null);

  const start = useCallback(async (user: User, offline: boolean) => {
    try {
      const session = await openSession(user);
      sessionRef.current = session;
      setState({ kind: 'ready', session, offline });
    } catch (err) {
      setState({
        kind: 'message',
        text:
          err instanceof LocalDbLockedError
            ? err.message
            : `This device's library could not be opened (${err instanceof Error ? err.message : String(err)}).`,
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchMe()
      .then((user) => {
        if (cancelled) return;
        if (user) void start(user, false);
        else setState({ kind: 'signedOut' });
      })
      .catch((err) => {
        if (cancelled) return;
        // No connection: open the library of the account last used on this device.
        const known = err instanceof NetworkError ? rememberedUser() : null;
        if (known) void start(known, true);
        else
          setState({
            kind: 'message',
            text: 'The server could not be reached, and this device has no library saved yet. Connect once to sign in.',
          });
      });
    return () => {
      cancelled = true;
    };
  }, [start]);

  const signOut = useCallback(async () => {
    const session = sessionRef.current;
    if (!session) return;
    await session.store.flushBodies();
    const pending = await session.store.pendingCount();
    if (
      pending > 0 &&
      !window.confirm(
        `${pending} change${pending === 1 ? ' has' : 's have'} not reached the server yet. ` +
          'Signing out removes them from this device for good. Sign out anyway?',
      )
    ) {
      return;
    }
    await logout().catch(() => {});
    await closeSession(session, { wipe: true });
    sessionRef.current = null;
    setState({ kind: 'signedOut' });
  }, []);

  switch (state.kind) {
    case 'loading':
      return <div className="centered muted">Opening your library…</div>;
    case 'message':
      return (
        <div className="centered">
          <p>{state.text}</p>
          <button type="button" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      );
    case 'signedOut':
      return <Login onSignedIn={(user) => void start(user, false)} />;
    case 'ready':
      return (
        <SessionContext.Provider value={state.session}>
          <Workspace onSignOut={signOut} />
        </SessionContext.Provider>
      );
  }
}
