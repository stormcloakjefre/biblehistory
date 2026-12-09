import { Ellipsis, FilePlus, FileUp, ListChecks, Mic, Plus } from 'lucide-react';
import { useState } from 'react';
import type { DocumentKind } from '../local/store.ts';
import { Menu, MenuItem } from '../Menu.tsx';
import { useSession, useStoreQuery } from '../session.ts';
import { buildOutline, flatten } from './outline.ts';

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
  onOpenProject,
}: {
  selected: string | null;
  onOpen: (id: string) => void;
  onImport: () => void;
  onReview: () => void;
  onOpenProject: (id: string) => void;
}) {
  const { store } = useSession();
  const docs = useStoreQuery(() => store.listDocuments(), []);
  const projects = useStoreQuery(() => store.study.projects(), []) ?? [];
  const placements = useStoreQuery(() => store.study.placements(), []) ?? [];
  const [series, setSeries] = useState('');
  const entries = useStoreQuery(
    () => (series && series !== NONE ? store.study.outline(series) : Promise.resolve([])),
    [series],
  );
  const [filter, setFilter] = useState('');

  const project = projects.find((p) => p.id === series);
  const seriesOf = new Map<string, string>();
  for (const p of placements)
    if (p.document_id && !seriesOf.has(p.document_id)) seriesOf.set(p.document_id, p.project_id);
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
    // A project lists its documents in outline order.
    const order = flatten(buildOutline((entries ?? []).filter((e) => e.role === 'manuscript')))
      .concat(flatten(buildOutline((entries ?? []).filter((e) => e.role !== 'manuscript'))))
      .flatMap((n) => (n.entry.document_id ? [n.entry.document_id] : []));
    const byId = new Map(shown.map((d) => [d.id, d]));
    shown = order.flatMap((id) => byId.get(id) ?? []);
  }

  return (
    <nav className="doc-list" aria-label="Your writing">
      <div className="pane-head doc-list-actions">
        <Menu
          label="New"
          align="start"
          buttonClassName="new-doc"
          button={
            <>
              <Plus size={17} aria-hidden="true" />
              New
            </>
          }
        >
          {(close) =>
            (['note', 'sermon', 'article', 'essay', 'outline'] as const).map((k) => (
              <MenuItem
                key={k}
                icon={k === 'sermon' ? <Mic size={16} /> : <FilePlus size={16} />}
                onSelect={() => {
                  close();
                  void create(k);
                }}
              >
                New {KIND_LABELS[k]?.toLowerCase()}
              </MenuItem>
            ))
          }
        </Menu>
        <span className="spacer" />
        <Menu
          label="More for your writing"
          buttonClassName="quiet icon-button"
          button={<Ellipsis size={20} aria-hidden="true" />}
        >
          {(close) => (
            <>
              <MenuItem
                icon={<FileUp size={16} />}
                hint="Word, Markdown, HTML or text files"
                onSelect={() => {
                  close();
                  onImport();
                }}
              >
                Import…
              </MenuItem>
              <MenuItem
                icon={<ListChecks size={16} />}
                hint="Check every quotation against its source"
                onSelect={() => {
                  close();
                  onReview();
                }}
              >
                Check citations
              </MenuItem>
            </>
          )}
        </Menu>
      </div>
      <div className="doc-list-filters">
        <select
          aria-label="Project"
          value={series}
          onChange={async (e) => {
            if (e.target.value === '__create__') {
              const title = window.prompt(
                'Name of the new project (a sermon series, a book, a study…)',
              );
              if (title?.trim()) {
                const id = await store.study.createProject(title);
                setSeries(id);
                onOpenProject(id);
              }
              return;
            }
            setSeries(e.target.value);
          }}
        >
          <option value="">All writing</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
          {projects.length > 0 && <option value={NONE}>Not in a project</option>}
          <option value="__create__">New project…</option>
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
            {shown.length} {shown.length === 1 ? 'document' : 'documents'}, in outline order
          </span>
          <span className="spacer" />
          <button type="button" className="quiet" onClick={() => onOpenProject(project.id)}>
            Outline
          </button>
        </div>
      )}
      {docs && docs.length === 0 && (
        <p className="muted small">Nothing written yet. Start something new, or import files.</p>
      )}
      {project && shown.length === 0 && (
        <p className="muted small">
          No documents in this project yet. Add them from its outline, or import files into it.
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
                {KIND_LABELS[d.kind] ?? d.kind} ·{' '}
                <time dateTime={d.updated_at} title={new Date(d.updated_at).toLocaleString()}>
                  {ago(d.updated_at)}
                </time>
                {!project && seriesOf.has(d.id) && (
                  <> · {titleOf.get(seriesOf.get(d.id) as string)}</>
                )}
              </span>
              {snippet(d.body_text, d.title) && (
                <span className="doc-snippet muted">{snippet(d.body_text, d.title)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** "just now", "5 min ago", "2 h ago", "yesterday", "3 days ago", then a date. */
function ago(iso: string): string {
  const then = new Date(iso);
  const mins = Math.round((Date.now() - then.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const sameYear = then.getFullYear() === new Date().getFullYear();
  return then.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** The first line of prose: skips blank lines, the title, and a short opening heading. */
function snippet(body: string, title: string): string {
  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && l.toLowerCase() !== title.trim().toLowerCase());
  const [first, second] = lines;
  const heading = first && second && first.length < 60 && !/[.!?:;,"”]$/.test(first);
  return (heading ? second : first) ?? '';
}
