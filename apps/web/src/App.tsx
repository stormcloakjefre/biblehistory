import { useEffect, useState } from 'react';
import { fetchMe, logout, type User } from './api.ts';
import { Login } from './Login.tsx';
import { Workspace } from './Workspace.tsx';

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'signedOut' }
  | { kind: 'signedIn'; user: User };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    fetchMe()
      .then((user) => setState(user ? { kind: 'signedIn', user } : { kind: 'signedOut' }))
      .catch(() => setState({ kind: 'error' }));
  }, []);

  switch (state.kind) {
    case 'loading':
      return <div className="centered muted">Opening your library…</div>;
    case 'error':
      return (
        <div className="centered">
          <p>The server could not be reached.</p>
          <button type="button" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      );
    case 'signedOut':
      return <Login onSignedIn={(user) => setState({ kind: 'signedIn', user })} />;
    case 'signedIn':
      return (
        <Workspace
          user={state.user}
          onSignOut={async () => {
            await logout();
            setState({ kind: 'signedOut' });
          }}
        />
      );
  }
}
