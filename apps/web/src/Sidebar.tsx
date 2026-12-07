import {
  Bookmark,
  BookOpen,
  Download,
  Globe,
  LibraryBig,
  type LucideIcon,
  MessageCircleQuestion,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { type ReaderPanel, setPanel, togglePanel, useReaderPanel } from './reader/panels.ts';
import { SyncBadge } from './SyncBadge.tsx';

export type Mode = 'read' | 'both' | 'write';

/** The study tools, in the order they appear in the sidebar and the phone's More menu. */
export const STUDY_TOOLS: { panel: ReaderPanel; label: string; hint: string; icon: LucideIcon }[] =
  [
    {
      panel: 'marks',
      label: 'Marks',
      hint: 'Your highlights, bookmarks and where you stopped reading',
      icon: Bookmark,
    },
    {
      panel: 'ask',
      label: 'Ask',
      hint: 'Ask a question, answered from passages in the library',
      icon: MessageCircleQuestion,
    },
    {
      panel: 'shelf',
      label: 'My uploads',
      hint: 'Books and papers you upload for yourself',
      icon: Upload,
    },
    {
      panel: 'downloads',
      label: 'Offline reading',
      hint: 'Download editions to read and search them without a connection',
      icon: Download,
    },
    {
      panel: 'elsewhere',
      label: 'Outside sources',
      hint: 'Authors and works the library links to but does not hold',
      icon: Globe,
    },
  ];

function Item({
  icon: Icon,
  label,
  hint,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="side-item"
      aria-current={active ? 'page' : undefined}
      title={hint}
      onClick={onClick}
    >
      <Icon size={18} aria-hidden="true" />
      <span className="side-label">{label}</span>
    </button>
  );
}

/** The workspace's left rail on a wide screen. */
export function Sidebar({ mode, onMode }: { mode: Mode; onMode: (m: Mode) => void }) {
  const panel = useReaderPanel();
  // Icons only on a smaller laptop, unless chosen otherwise.
  const [collapsed, setCollapsed] = useState(() => {
    const chosen = localStorage.getItem('rlw:side');
    return chosen ? chosen === 'closed' : window.innerWidth < 1200;
  });
  const toggle = () => {
    setCollapsed(!collapsed);
    localStorage.setItem('rlw:side', collapsed ? 'open' : 'closed');
  };
  const reading = mode !== 'write';
  return (
    <nav className="sidebar" aria-label="Workspace" data-collapsed={collapsed || undefined}>
      <div className="side-group">
        <Item
          icon={LibraryBig}
          label="Library"
          hint="Every book in the library, as covers"
          active={reading && panel === 'library'}
          onClick={() => togglePanel('library')}
        />
        <Item
          icon={BookOpen}
          label="Read"
          hint="The library text"
          active={reading && panel === null}
          onClick={() => {
            setPanel(null);
            if (mode === 'write') onMode('both');
          }}
        />
        <Item
          icon={PenLine}
          label="Write"
          hint="Your sermons, notes and studies"
          active={mode !== 'read'}
          onClick={() => {
            if (mode === 'read') onMode('both');
          }}
        />
      </div>
      <div className="side-group">
        <span className="side-heading">Study</span>
        {STUDY_TOOLS.map((t) => (
          <Item
            key={t.panel}
            icon={t.icon}
            label={t.label}
            hint={t.hint}
            active={reading && panel === t.panel}
            onClick={() => togglePanel(t.panel)}
          />
        ))}
      </div>
      <div className="side-foot">
        <SyncBadge />
        <button
          type="button"
          className="quiet icon-button side-toggle"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={toggle}
        >
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>
    </nav>
  );
}
