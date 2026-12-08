import { Bookmark, BookOpen, Columns2, Ellipsis, LibraryBig, PenLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { AccountMenu } from './AccountMenu.tsx';
import { Brand } from './Brand.tsx';
import { DeviceCheck } from './DeviceCheck.tsx';
import { ExportDialog } from './export/ExportDialog.tsx';
import { Menu, MenuItem } from './Menu.tsx';
import { onOpenInReader } from './reader/navigate.ts';
import { onPanelOpened, setPanel, useReaderPanel } from './reader/panels.ts';
import { ReaderPane } from './reader/ReaderPane.tsx';
import { type Mode, Sidebar, STUDY_TOOLS } from './Sidebar.tsx';
import { SyncBadge } from './SyncBadge.tsx';
import { onOpenDocument } from './writing/docLinks.ts';
import { WritingPane } from './writing/WritingPane.tsx';

/** Side by side on a laptop or a landscape iPad; one pane at a time on a narrow screen. */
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

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = localStorage.getItem(key);
  return (allowed as readonly string[]).includes(v ?? '') ? (v as T) : fallback;
}

const MODES: { mode: Mode; label: string; icon: typeof BookOpen }[] = [
  { mode: 'read', label: 'Read only', icon: BookOpen },
  { mode: 'both', label: 'Read & Write', icon: Columns2 },
  { mode: 'write', label: 'Writing only', icon: PenLine },
];

export function Workspace({ onSignOut }: { onSignOut: () => void }) {
  const wide = useWide();
  const panel = useReaderPanel();
  const [checking, setChecking] = useState(false);
  const [exporting, setExporting] = useState(false);
  // On a wide screen: one pane or both. On a narrow one: which pane shows.
  const [mode, setModeState] = useState<Mode>(() =>
    stored('rlw:mode', ['read', 'both', 'write'], 'both'),
  );
  const [tab, setTabState] = useState<'read' | 'write'>(() =>
    stored('rlw:tab', ['read', 'write'], 'read'),
  );
  const setMode = (m: Mode) => {
    setModeState(m);
    localStorage.setItem('rlw:mode', m);
  };
  const setTab = (t: 'read' | 'write') => {
    setTabState(t);
    localStorage.setItem('rlw:tab', t);
  };

  // Whatever asks for the reader (a citation's source, a study tool) brings it
  // into view; opening a document ("cited in…") brings in the writing pane.
  useEffect(() => {
    const showReader = () => {
      setTabState('read');
      localStorage.setItem('rlw:tab', 'read');
      setModeState((m) => {
        const next = m === 'write' ? 'both' : m;
        localStorage.setItem('rlw:mode', next);
        return next;
      });
    };
    const showWriter = () => {
      setTabState('write');
      localStorage.setItem('rlw:tab', 'write');
      setModeState((m) => {
        const next = m === 'read' ? 'both' : m;
        localStorage.setItem('rlw:mode', next);
        return next;
      });
    };
    const offs = [
      onOpenInReader(showReader),
      onPanelOpened(showReader),
      onOpenDocument(showWriter),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, []);

  const layout = useDefaultLayout({
    id: 'workspace-wide',
    storage: localStorage,
    onlySaveAfterUserInteractions: true,
  });

  const account = (
    <AccountMenu
      onExport={() => setExporting(true)}
      onStorage={() => setChecking(true)}
      onSignOut={onSignOut}
    />
  );

  return (
    <div className="app" data-layout={wide ? 'wide' : 'narrow'}>
      <header className="topbar">
        <Brand />
        <span className="spacer" />
        {wide ? (
          <fieldset className="segmented mode-switch" aria-label="Layout">
            {MODES.map(({ mode: m, label, icon: Icon }) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                title={label}
                onClick={() => setMode(m)}
              >
                <Icon size={16} aria-hidden="true" />
                <span className="mode-label">{label}</span>
              </button>
            ))}
          </fieldset>
        ) : (
          <span className="sync-compact">
            <SyncBadge />
          </span>
        )}
        {account}
      </header>
      {wide ? (
        <div className="shell">
          <Sidebar mode={mode} onMode={setMode} />
          {/* Both panes stay mounted in every mode, so switching keeps the
              reading place, an Ask conversation and the open document; a
              single-pane mode only hides the other (styles.css). */}
          <Group
            className="panes"
            orientation="horizontal"
            data-mode={mode}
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
        </div>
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
          <nav className="tabbar" aria-label="Workspace">
            <button
              type="button"
              aria-current={tab === 'read' && panel === 'library' ? 'page' : undefined}
              onClick={() => setPanel('library')}
            >
              <LibraryBig size={20} aria-hidden="true" />
              Library
            </button>
            <button
              type="button"
              aria-current={tab === 'read' && panel === null ? 'page' : undefined}
              onClick={() => {
                setPanel(null);
                setTab('read');
              }}
            >
              <BookOpen size={20} aria-hidden="true" />
              Read
            </button>
            <button
              type="button"
              aria-current={tab === 'write' ? 'page' : undefined}
              onClick={() => setTab('write')}
            >
              <PenLine size={20} aria-hidden="true" />
              Write
            </button>
            <button
              type="button"
              aria-current={tab === 'read' && panel === 'marks' ? 'page' : undefined}
              onClick={() => setPanel('marks')}
            >
              <Bookmark size={20} aria-hidden="true" />
              Marks
            </button>
            <Menu
              label="More"
              className="tab-more"
              buttonClassName=""
              placement="above"
              button={
                <>
                  <Ellipsis size={20} aria-hidden="true" />
                  More
                </>
              }
            >
              {(close) =>
                STUDY_TOOLS.filter((t) => t.panel !== 'marks').map(
                  ({ panel: p, label, hint, icon: Icon }) => (
                    <MenuItem
                      key={p}
                      icon={<Icon size={16} />}
                      hint={hint}
                      onSelect={() => {
                        close();
                        setPanel(p);
                      }}
                    >
                      {label}
                    </MenuItem>
                  ),
                )
              }
            </Menu>
          </nav>
        </div>
      )}
      {checking && <DeviceCheck onClose={() => setChecking(false)} />}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </div>
  );
}
