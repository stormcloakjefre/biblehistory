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

/** "" = everything; NONE = documents in no series; otherwise a series id. */
const NONE = '__none__';

export function DocumentList({
  selected,
  onOpen,
  onImport,
  onReview,
}: {
  selected: string | null;
  onOpen: (id: string) => void;
  onImport: () => void;
  onReview: () => void;
}) {
  const { store } = useSession();
  const docs = useStoreQuery(() => store.listDocuments(), []);
  const projects = useStoreQuery(() => store.study.projects(), []) ?? [];
  const placements = useStoreQuery(() => store.study.placements(), []) ?? [];
  const [filter, setFilter] = useState('');
  const [series, setSeries] = useState('');

  const project = projects.find((p) => p.id === series);
  const seriesOf = new Map(placements.map((p) => [p.document_id, p.project_id]));
  const titleOf = new Map(projects.map((p) => [p.id, p.title]));

  const create = async (kind: DocumentKind) => {
    const id = await store.createDocument(kind);
    if (project) await store.study.setDocumentProject(id, project.id);
    onOpen(id);
  };

  const needle = filter.trim().toLowerCase();
  let shown = (docs ?? []).filter(
    (d) =>
      !needle ||
      d.title.toLowerCase().includes(needle) ||
      d.body_text.toLowerCase().includes(needle),
  );
  if (series === NONE) shown = shown.filter((d) => !seriesOf.has(d.id));
  else if (project) {
    // A series lists its documents in the series' order.
    const order = placements.filter((p) => p.project_id === project.id).map((p) => p.document_id);
    const byId = new Map(shown.map((d) => [d.id, d]));
    shown = order.flatMap((id) => byId.get(id) ?? []);
  }

  const rename = () => {
    if (!project) return;
    const title = window.prompt('Rename the series', project.title);
    if (title?.trim()) void store.study.updateProject(project.id, { title: title.trim() });
  };
  const remove = () => {
    if (!project) return;
    if (
      window.confirm(
        `Delete the series “${project.title}”? Its documents are kept, outside any series.`,
      )
    ) {
      void store.study.deleteProject(project.id);
      setSeries('');
    }
  };

  return (
    <nav className="doc-list" aria-label="Your writing">
      <div className="doc-list-actions">
        <button type="button" onClick={() => void create('note')}>
          New note
        </button>
        <button type="button" className="quiet" onClick={() => void create('sermon')}>
          New sermon
        </button>
        <button type="button" className="quiet" onClick={onImport}>
          Import…
        </button>
        <button type="button" className="quiet" onClick={onReview}>
          Check citations
        </button>
      </div>
      <div className="doc-list-filters">
        <select
          aria-label="Series"
          value={series}
          onChange={async (e) => {
            if (e.target.value === '__create__') {
              const title = window.prompt('Name of the new series');
              if (title?.trim()) setSeries(await store.study.createProject(title));
              return;
            }
            setSeries(e.target.value);
          }}
        >
          <option value="">All writing</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              Series: {p.title}
            </option>
          ))}
          {projects.length > 0 && <option value={NONE}>Not in a series</option>}
          <option value="__create__">New series…</option>
        </select>
        <input
          type="search"
          placeholder="Filter"
          aria-label="Filter your writing"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {project && (
        <div className="series-head">
          <span className="muted small">
            {shown.length} {shown.length === 1 ? 'document' : 'documents'}, in series order
          </span>
          <span className="spacer" />
          <button type="button" className="quiet" onClick={rename}>
            Rename
          </button>
          <button type="button" className="quiet" onClick={remove}>
            Delete series
          </button>
        </div>
      )}
      {docs && docs.length === 0 && (
        <p className="muted small">Nothing written yet. Start something new, or import files.</p>
      )}
      {project && shown.length === 0 && (
        <p className="muted small">
          No documents in this series yet. Choose the series in a document, or import files into it.
        </p>
      )}
      <ul>
        {shown.map((d, i) => (
          <li key={d.id} className={project ? 'in-series' : undefined}>
            <button
              type="button"
              className="doc-item"
              aria-current={d.id === selected ? 'true' : undefined}
              onClick={() => onOpen(d.id)}
            >
              <span className="doc-title">
                {project && <span className="muted">{i + 1}. </span>}
                {d.title || 'Untitled'}
              </span>
              <span className="doc-meta muted">
                {KIND_LABELS[d.kind] ?? d.kind} · {new Date(d.updated_at).toLocaleDateString()}
                {!project && seriesOf.has(d.id) && (
                  <> · {titleOf.get(seriesOf.get(d.id) as string)}</>
                )}
              </span>
              {d.body_text && (
                <span className="doc-snippet muted">{d.body_text.split('\n')[0]}</span>
              )}
            </button>
            {project && (
              <span className="order">
                <button
                  type="button"
                  className="quiet"
                  aria-label={`Move “${d.title || 'Untitled'}” earlier`}
                  disabled={i === 0}
                  onClick={() => void store.study.moveInProject(project.id, d.id, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="quiet"
                  aria-label={`Move “${d.title || 'Untitled'}” later`}
                  disabled={i === shown.length - 1}
                  onClick={() => void store.study.moveInProject(project.id, d.id, 1)}
                >
                  ↓
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
