import { useEffect, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { DeviceCheck } from './DeviceCheck.tsx';
import { SyncBadge } from './SyncBadge.tsx';
import { useSession } from './session.ts';
import { WritingPane } from './writing/WritingPane.tsx';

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

export function Workspace({ onSignOut }: { onSignOut: () => void }) {
  const { user } = useSession();
  const wide = useWide();
  const [checking, setChecking] = useState(false);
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
        <SyncBadge />
        <button type="button" className="quiet" onClick={() => setChecking(true)}>
          This device
        </button>
        <span className="muted user-name">{user.display_name}</span>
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
          <WritingPane />
        </Panel>
      </Group>
      {checking && <DeviceCheck onClose={() => setChecking(false)} />}
    </div>
  );
}
