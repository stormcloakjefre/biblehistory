import {
  Bookmark,
  BookOpen,
  Compass,
  Download,
  Globe,
  History,
  LibraryBig,
  type LucideIcon,
  MessageCircleQuestion,
  PanelLeftClose,
  PanelLeftOpen,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { type ReaderPanel, setPanel, useReaderPanel } from './reader/panels.ts';
import { SyncBadge } from './SyncBadge.tsx';

export type Mode = 'read' | 'both' | 'write';

/** The study tools, in the order they appear in the sidebar and the phone's More menu. */
export const STUDY_TOOLS: { panel: ReaderPanel; label: string; hint: string; icon: LucideIcon }[] =
  [
    {
      panel: 'timeline',
      label: 'Timeline',
      hint: 'The church’s history, with the library’s authors and books on it',
      icon: History,
    },
    {
      panel: 'guide',
      label: 'Passage guide',
      hint: 'Everything the library holds on the verse you are reading',
      icon: Compass,
    },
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
      aria-label={label}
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
  // One place is current: the text, or the tool open in its place. In
  // Writing only nothing in the reader is showing, so nothing is current.
  const reading = mode !== 'write';
  const open = (p: ReaderPanel | null) => {
    setPanel(p);
    if (!reading) onMode('both');
  };
  return (
    <nav className="sidebar" aria-label="Workspace" data-collapsed={collapsed || undefined}>
      <div className="side-group">
        <Item
          icon={LibraryBig}
          label="Library"
          hint="Every book in the library, as covers"
          active={reading && panel === 'library'}
          onClick={() => open('library')}
        />
        <Item
          icon={BookOpen}
          label="Read"
          hint="The text you are reading"
          active={reading && panel === null}
          onClick={() => open(null)}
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
            onClick={() => open(t.panel)}
          />
        ))}
      </div>
      <figure className="side-epigraph">
        <blockquote>
          Study to shew thyself approved unto God, a workman that needeth not to be ashamed.
        </blockquote>
        <figcaption>2 Timothy 2:15</figcaption>
      </figure>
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
