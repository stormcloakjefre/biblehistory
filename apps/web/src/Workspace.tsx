import { useEffect, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { DeviceCheck } from './DeviceCheck.tsx';
import { ExportDialog } from './export/ExportDialog.tsx';
import { onOpenInReader } from './reader/navigate.ts';
import { ReaderPane } from './reader/ReaderPane.tsx';
import { SyncBadge } from './SyncBadge.tsx';
import { useSession } from './session.ts';
import { onOpenDocument } from './writing/docLinks.ts';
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
  const [exporting, setExporting] = useState(false);
  const [tab, setTab] = useState<'read' | 'write'>(() =>
    localStorage.getItem('rlw:tab') === 'write' ? 'write' : 'read',
  );
  const switchTab = (t: 'read' | 'write') => {
    setTab(t);
    localStorage.setItem('rlw:tab', t);
  };
  // Opening a citation's source shows the reader on a narrow screen.
  useEffect(
    () =>
      onOpenInReader(() => {
        setTab('read');
        localStorage.setItem('rlw:tab', 'read');
      }),
    [],
  );
  // Opening a document from the reader ("cited in…") shows the writing pane.
  useEffect(
    () =>
      onOpenDocument(() => {
        setTab('write');
        localStorage.setItem('rlw:tab', 'write');
      }),
    [],
  );
  const layout = useDefaultLayout({
    id: 'workspace-wide',
    storage: localStorage,
    onlySaveAfterUserInteractions: true,
  });

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Research Library</span>
        <span className="spacer" />
        <SyncBadge />
        <button type="button" className="quiet" onClick={() => setExporting(true)}>
          Export
        </button>
        <button type="button" className="quiet" onClick={() => setChecking(true)}>
          This device
        </button>
        <span className="muted user-name">{user.display_name}</span>
        <button type="button" className="quiet" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      {wide ? (
        <Group
          className="panes"
          orientation="horizontal"
          defaultLayout={layout.defaultLayout}
          onLayoutChanged={layout.onLayoutChanged}
        >
          <Panel id="reader" minSize="20" defaultSize="55">
            <ReaderPane />
          </Panel>
          <Separator className="separator" />
          <Panel id="writing" minSize="20" defaultSize="45">
            <WritingPane />
          </Panel>
        </Group>
      ) : (
        // Phone or portrait iPad: one pane at a time. Both stay mounted, so
        // switching keeps the reading place and the open document.
        <div className="tabbed">
          <div className="tab-pane" hidden={tab !== 'read'}>
            <ReaderPane />
          </div>
          <div className="tab-pane" hidden={tab !== 'write'}>
            <WritingPane />
          </div>
          <nav className="tabbar" aria-label="Panes">
            <button type="button" aria-pressed={tab === 'read'} onClick={() => switchTab('read')}>
              Read
            </button>
            <button type="button" aria-pressed={tab === 'write'} onClick={() => switchTab('write')}>
              Write
            </button>
          </nav>
        </div>
      )}
      {checking && <DeviceCheck onClose={() => setChecking(false)} />}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </div>
  );
}
