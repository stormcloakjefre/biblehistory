import { useState } from 'react';
import type { DocumentKind } from '../local/store.ts';
import { useSession, useStoreQuery } from '../session.ts';

export const KIND_LABELS: Record<string, string> = {
  note: 'Note',
  sermon: 'Sermon',
  article: 'Article',
  essay: 'Essay',
  outline: 'Outline',
  other: 'Other',
  blog_post: 'Blog post',
  paper: 'Paper',
  chapter: 'Chapter',
  manuscript: 'Manuscript',
};

export function DocumentList({
  selected,
  onOpen,
}: {
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  const { store } = useSession();
  const docs = useStoreQuery(() => store.listDocuments(), []);
  const [filter, setFilter] = useState('');

  const create = async (kind: DocumentKind) => onOpen(await store.createDocument(kind));
  const needle = filter.trim().toLowerCase();
  const shown = (docs ?? []).filter(
    (d) =>
      !needle ||
      d.title.toLowerCase().includes(needle) ||
      d.body_text.toLowerCase().includes(needle),
  );

  return (
    <nav className="doc-list" aria-label="Your writing">
      <div className="doc-list-actions">
        <button type="button" onClick={() => void create('note')}>
          New note
        </button>
        <button type="button" className="quiet" onClick={() => void create('sermon')}>
          New sermon
        </button>
      </div>
      <input
        type="search"
        placeholder="Filter"
        aria-label="Filter your writing"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {docs && docs.length === 0 && <p className="muted small">Nothing written yet.</p>}
      <ul>
        {shown.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="doc-item"
              aria-current={d.id === selected ? 'true' : undefined}
              onClick={() => onOpen(d.id)}
            >
              <span className="doc-title">{d.title || 'Untitled'}</span>
              <span className="doc-meta muted">
                {KIND_LABELS[d.kind] ?? d.kind} · {new Date(d.updated_at).toLocaleDateString()}
              </span>
              {d.body_text && (
                <span className="doc-snippet muted">{d.body_text.split('\n')[0]}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
