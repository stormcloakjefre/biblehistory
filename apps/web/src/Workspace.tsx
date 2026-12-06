import { useEffect, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import type { User } from './api.ts';

/** Side by side on a laptop or a landscape iPad; stacked on a narrow screen. */
function useWide() {
  const query = '(min-width: 900px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

export function Workspace({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const wide = useWide();
  const layout = useDefaultLayout({
    id: wide ? 'workspace-wide' : 'workspace-narrow',
    storage: localStorage,
    onlySaveAfterUserInteractions: true,
  });

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Research Library</span>
        <span className="spacer" />
        <span className="muted">{user.display_name}</span>
        <button type="button" className="quiet" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      <Group
        key={wide ? 'wide' : 'narrow'}
        className="panes"
        orientation={wide ? 'horizontal' : 'vertical'}
        defaultLayout={layout.defaultLayout}
        onLayoutChanged={layout.onLayoutChanged}
      >
        <Panel id="reader" minSize="20" defaultSize="55">
          <section className="pane" aria-label="Source reader">
            <h2>Library</h2>
            <p className="muted">
              The source reader opens here: Scripture and the Fathers, with your place, bookmarks
              and highlights.
            </p>
          </section>
        </Panel>
        <Separator className="separator" />
        <Panel id="writing" minSize="20" defaultSize="45">
          <section className="pane" aria-label="Notes and writing">
            <h2>Writing</h2>
            <p className="muted">
              Notes, sermons and articles open here, with citations that lead back to the exact
              passage.
            </p>
          </section>
        </Panel>
      </Group>
    </div>
  );
}
