/**
 * A project and its outline (2.3): a sermon series, a book, an article series
 * or a study. The manuscript is a tree of sections and documents in reading
 * order; the research is what you gathered for it: bookmarks, highlights,
 * notes and whole texts. Nothing is copied: a document, bookmark or
 * highlight can sit in several projects and stays where it is.
 */
import { useMemo, useState } from 'react';
import { compileProject, footnoteText, safeName, saveFile } from '../export/archive.ts';
import type { DocumentKind, DocumentSummary } from '../local/store.ts';
import { STATUSES, type Status } from '../local/store.ts';
import type { Mark, Project, ProjectItem, ProjectKind, Source } from '../local/study.ts';
import { openInReader } from '../reader/navigate.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { useEditions } from './citations.tsx';
import { STATUS_LABELS } from './DocumentEditor.tsx';
import { KIND_LABELS } from './DocumentList.tsx';
import { buildOutline, flatten, type OutlineNode } from './outline.ts';

export const PROJECT_KINDS: Record<ProjectKind, string> = {
  sermon_series: 'Sermon series',
  book: 'Book',
  article_series: 'Article series',
  study: 'Study',
  general: 'Project',
};

/** What a new document in each kind of project is. */
const NEW_KIND: Record<ProjectKind, DocumentKind> = {
  sermon_series: 'sermon',
  book: 'chapter',
  article_series: 'article',
  study: 'note',
  general: 'note',
};

export function ProjectOutline({
  projectId,
  onOpen,
  onClose,
}: {
  projectId: string;
  onOpen: (documentId: string) => void;
  onClose: () => void;
}) {
  const { store } = useSession();
  const projects = useStoreQuery(() => store.study.projects(), []);
  const project = projects?.find((p) => p.id === projectId);
  const entries = useStoreQuery(() => store.study.outline(projectId), [projectId]) ?? [];
  const docs = useStoreQuery(() => store.listDocuments(), []) ?? [];
  const words = useStoreQuery(() => store.wordCounts(), []) ?? new Map<string, number>();
  const marks = useStoreQuery(() => store.study.marks(), []) ?? [];
  const editions = useEditions();
  const [adding, setAdding] = useState(false);

  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const manuscript = useMemo(
    () => buildOutline(entries.filter((e) => e.role === 'manuscript')),
    [entries],
  );
  const research = useMemo(
    () => flatten(buildOutline(entries.filter((e) => e.role !== 'manuscript'))),
    [entries],
  );

  if (projects && !project) return <ProjectGone onClose={onClose} />;
  if (!project) return null;

  const inManuscript = flatten(manuscript).flatMap((n) =>
    n.entry.document_id ? [docById.get(n.entry.document_id)].filter(Boolean) : [],
  ) as DocumentSummary[];
  const total = inManuscript.reduce((sum, d) => sum + (words.get(d.id) ?? 0), 0);
  const complete = inManuscript.filter((d) => d.status === 'complete').length;
  const inProject = new Set(entries.flatMap((e) => (e.document_id ? [e.document_id] : [])));

  const newDocument = async () => {
    const id = await store.createDocument(NEW_KIND[project.kind]);
    await store.study.addToProject(project.id, { document_id: id });
    onOpen(id);
  };
  const newSection = async () => {
    const label = window.prompt(
      project.kind === 'book' ? 'Name of the part or section' : 'Name of the section',
    );
    if (label?.trim()) await store.study.addToProject(project.id, { label });
  };
  const compile = async () => {
    const bodies = new Map<string, { title: string; body: import('@rlw/core').PMNode }>();
    for (const d of inManuscript)
      bodies.set(d.id, { title: d.title, body: await store.bodyJson(d.id) });
    const footnote = footnoteText(
      await store.study.citations(),
      await store.db.query<Source>('select * from source'),
      editions,
    );
    saveFile(
      compileProject(project, entries, bodies, footnote),
      `${safeName(project.title)}.md`,
      'text/markdown',
    );
  };

  return (
    <section className="editor project" aria-label={`Project: ${project.title}`}>
      <div className="editor-bar">
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
        <select
          aria-label="Kind of project"
          value={project.kind}
          onChange={(e) =>
            void store.study.updateProject(project.id, { kind: e.target.value as ProjectKind })
          }
        >
          {Object.entries(PROJECT_KINDS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Project status"
          value={project.status}
          onChange={(e) =>
            void store.study.updateProject(project.id, { status: e.target.value as Status })
          }
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button
          type="button"
          className="quiet"
          onClick={() => void compile()}
          disabled={!inManuscript.length}
        >
          Download manuscript
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => {
            if (
              window.confirm(
                `Delete the project “${project.title}”? Its documents, bookmarks and highlights are kept.`,
              )
            ) {
              void store.study.deleteProject(project.id);
              onClose();
            }
          }}
        >
          Delete
        </button>
      </div>
      <ProjectText project={project} />
      <p className="muted project-summary" role="status">
        {inManuscript.length} {inManuscript.length === 1 ? 'document' : 'documents'} ·{' '}
        {total.toLocaleString()} words · {complete} complete
      </p>

      <h3 className="outline-heading">Manuscript</h3>
      {manuscript.length === 0 && (
        <p className="muted small">
          Nothing here yet. Start a new {KIND_LABELS[NEW_KIND[project.kind]]?.toLowerCase()}, add
          writing you already have, or add sections to plan the outline.
        </p>
      )}
      <ol className="outline">
        <Rows nodes={manuscript} docById={docById} words={words} onOpen={onOpen} />
      </ol>
      <div className="outline-add">
        <button type="button" onClick={() => void newDocument()}>
          New {KIND_LABELS[NEW_KIND[project.kind]]?.toLowerCase()}
        </button>
        <select
          aria-label="Add writing you already have"
          value=""
          onChange={(e) => {
            if (e.target.value)
              void store.study.addToProject(project.id, { document_id: e.target.value });
          }}
        >
          <option value="">Add existing writing…</option>
          {docs
            .filter((d) => !inProject.has(d.id))
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.title || 'Untitled'} ({KIND_LABELS[d.kind] ?? d.kind})
              </option>
            ))}
        </select>
        <button type="button" className="quiet" onClick={() => void newSection()}>
          New section…
        </button>
      </div>

      <h3 className="outline-heading">Research</h3>
      {research.length === 0 && (
        <p className="muted small">
          Gather bookmarks, highlights, notes and whole texts for this project. They stay where they
          are; the project only lists them.
        </p>
      )}
      <ul className="outline research">
        {research.map((n) => (
          <ResearchRow
            key={n.entry.id}
            node={n}
            doc={n.entry.document_id ? docById.get(n.entry.document_id) : undefined}
            mark={marks.find((m) => m.id === (n.entry.bookmark_id ?? n.entry.highlight_id))}
            editionTitle={editions.find((e) => e.id === n.entry.edition_id)?.title}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {adding ? (
        <AddResearch
          project={project}
          entries={entries}
          docs={docs}
          marks={marks}
          editions={editions.map((e) => ({ id: e.id, title: e.title }))}
          onDone={() => setAdding(false)}
        />
      ) : (
        <div className="outline-add">
          <button type="button" className="quiet" onClick={() => setAdding(true)}>
            Add research…
          </button>
        </div>
      )}
    </section>
  );
}

function ProjectGone({ onClose }: { onClose: () => void }) {
  return (
    <section className="editor project">
      <p className="muted">This project has been deleted.</p>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </section>
  );
}

/** Title and description, saved when you leave the field. */
function ProjectText({ project }: { project: Project }) {
  const { store } = useSession();
  const [title, setTitle] = useState(project.title);
  const [description, setDescription] = useState(project.description ?? '');
  return (
    <>
      <input
        className="title"
        aria-label="Project title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => {
          if (title.trim() && title !== project.title)
            void store.study.updateProject(project.id, { title: title.trim() });
        }}
      />
      <textarea
        className="project-description"
        aria-label="Description"
        placeholder="What this project is about (optional)"
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        onBlur={() => {
          if (description !== (project.description ?? ''))
            void store.study.updateProject(project.id, { description: description.trim() || null });
        }}
      />
    </>
  );
}

function Rows({
  nodes,
  docById,
  words,
  onOpen,
}: {
  nodes: OutlineNode<ProjectItem>[];
  docById: Map<string, DocumentSummary>;
  words: Map<string, number>;
  onOpen: (id: string) => void;
}) {
  const { store } = useSession();
  return nodes.map((node, i) => {
    const e = node.entry;
    const doc = e.document_id ? docById.get(e.document_id) : undefined;
    const name = doc ? doc.title || 'Untitled' : (e.label ?? 'Section');
    const move = (how: 'up' | 'down' | 'in' | 'out') => void store.study.moveEntry(e.id, how);
    return (
      <li key={e.id} className={doc ? 'outline-doc' : 'outline-section'}>
        <div className="outline-row">
          {doc ? (
            <button type="button" className="outline-name" onClick={() => onOpen(doc.id)}>
              {name}
            </button>
          ) : e.document_id ? (
            <span className="outline-name muted">A document not on this device</span>
          ) : (
            <strong className="outline-name">{name}</strong>
          )}
          {doc && (
            <span className="outline-meta muted">
              {KIND_LABELS[doc.kind] ?? doc.kind} ·{' '}
              <span className={`status status-${doc.status}`}>
                {STATUS_LABELS[doc.status as Status] ?? doc.status}
              </span>{' '}
              · {(words.get(doc.id) ?? 0).toLocaleString()} words
            </span>
          )}
          <span className="outline-actions">
            <button
              type="button"
              className="quiet mini"
              aria-label={`Move “${name}” up`}
              disabled={i === 0}
              onClick={() => move('up')}
            >
              ↑
            </button>
            <button
              type="button"
              className="quiet mini"
              aria-label={`Move “${name}” down`}
              disabled={i === nodes.length - 1}
              onClick={() => move('down')}
            >
              ↓
            </button>
            <button
              type="button"
              className="quiet mini"
              aria-label={`Move “${name}” out of its section`}
              disabled={node.depth === 0}
              onClick={() => move('out')}
            >
              ←
            </button>
            <button
              type="button"
              className="quiet mini"
              aria-label={`Move “${name}” into the item above`}
              disabled={i === 0}
              onClick={() => move('in')}
            >
              →
            </button>
            {!e.document_id && (
              <button
                type="button"
                className="quiet mini"
                onClick={() => {
                  const label = window.prompt('Rename the section', name);
                  if (label?.trim()) void store.study.renameEntry(e.id, label);
                }}
              >
                Rename
              </button>
            )}
            <button
              type="button"
              className="quiet mini"
              aria-label={`Take “${name}” out of the project`}
              title={
                doc
                  ? 'Take it out of this project (the document is kept)'
                  : 'Remove the section (what is in it moves up)'
              }
              onClick={() => void store.study.removeEntry(e.id)}
            >
              ✕
            </button>
          </span>
        </div>
        {node.children.length > 0 && (
          <ol className="outline">
            <Rows nodes={node.children} docById={docById} words={words} onOpen={onOpen} />
          </ol>
        )}
      </li>
    );
  });
}

function ResearchRow({
  node,
  doc,
  mark,
  editionTitle,
  onOpen,
}: {
  node: OutlineNode<ProjectItem>;
  doc: DocumentSummary | undefined;
  mark: Mark | undefined;
  editionTitle: string | undefined;
  onOpen: (id: string) => void;
}) {
  const { store } = useSession();
  const e = node.entry;
  let what: string;
  let body: React.ReactNode;
  if (e.document_id) {
    what = 'Note';
    body = doc ? (
      <button type="button" className="outline-name" onClick={() => onOpen(doc.id)}>
        {doc.title || 'Untitled'}
      </button>
    ) : (
      <span className="muted">A document not on this device</span>
    );
  } else if (e.bookmark_id || e.highlight_id) {
    what = e.bookmark_id ? 'Bookmark' : 'Highlight';
    body = mark ? (
      <button
        type="button"
        className="outline-name"
        onClick={() =>
          openInReader({
            editionId: mark.edition_id,
            sectionId: mark.section_id,
            passageId: mark.start_passage_id,
          })
        }
      >
        {mark.label || 'Passage'}
        <MarkText mark={mark} max={140} />
      </button>
    ) : (
      <span className="muted">Deleted, or not on this device</span>
    );
  } else if (e.edition_id) {
    what = 'Text';
    body = (
      <button
        type="button"
        className="outline-name"
        onClick={() =>
          openInReader({ editionId: e.edition_id as string, sectionId: null, passageId: null })
        }
      >
        {editionTitle ?? 'A text in the library'}
      </button>
    );
  } else {
    what = 'Section';
    body = <strong>{e.label}</strong>;
  }
  return (
    <li className="outline-row">
      <span className="research-kind muted">{what}</span>
      <span className="research-body">{body}</span>
      <button
        type="button"
        className="quiet mini"
        aria-label="Take it out of the project"
        onClick={() => void store.study.removeEntry(e.id)}
      >
        ✕
      </button>
    </li>
  );
}

/** A highlight's words, or a bookmark's title (a bookmark marks a place, not words). */
function MarkText({ mark, max }: { mark: Mark; max: number }) {
  const text = mark.exact.trim() || mark.title?.trim() || '';
  if (!text) return null;
  const cut = text.length > max ? `${text.slice(0, max)}…` : text;
  return <span className="research-quote"> {mark.exact.trim() ? `“${cut}”` : cut}</span>;
}

/** Pick bookmarks, highlights, notes or texts to list under the research. */
function AddResearch({
  project,
  entries,
  docs,
  marks,
  editions,
  onDone,
}: {
  project: Project;
  entries: ProjectItem[];
  docs: DocumentSummary[];
  marks: Mark[];
  editions: { id: string; title: string }[];
  onDone: () => void;
}) {
  const { store } = useSession();
  const [q, setQ] = useState('');
  const have = new Set(
    entries.flatMap((e) => [e.document_id, e.bookmark_id, e.highlight_id, e.edition_id]),
  );
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const add = (target: Parameters<typeof store.study.addToProject>[1]) =>
    void store.study.addToProject(project.id, target, { role: 'research' });
  const shownMarks = marks
    .filter(
      (m) => !have.has(m.id) && hit(`${m.label} ${m.exact} ${m.comment ?? ''} ${m.tags.join(' ')}`),
    )
    .slice(0, 30);
  const shownDocs = docs.filter((d) => !have.has(d.id) && hit(d.title)).slice(0, 15);
  const shownTexts = words.length
    ? editions.filter((e) => !have.has(e.id) && hit(e.title)).slice(0, 10)
    : [];
  return (
    <div className="add-research">
      <div className="outline-add">
        <input
          type="search"
          aria-label="Find bookmarks, highlights, notes or texts"
          placeholder="Find bookmarks, highlights, notes or texts"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="button" className="quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <ul className="pick-list">
        {shownMarks.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              className="quiet mini"
              onClick={() =>
                add(m.kind === 'bookmark' ? { bookmark_id: m.id } : { highlight_id: m.id })
              }
            >
              Add
            </button>{' '}
            <span className="muted">{m.kind === 'bookmark' ? 'Bookmark' : 'Highlight'}:</span>{' '}
            {m.label} <MarkText mark={m} max={100} />
          </li>
        ))}
        {shownDocs.map((d) => (
          <li key={d.id}>
            <button type="button" className="quiet mini" onClick={() => add({ document_id: d.id })}>
              Add
            </button>{' '}
            <span className="muted">{KIND_LABELS[d.kind] ?? d.kind}:</span> {d.title || 'Untitled'}
          </li>
        ))}
        {shownTexts.map((e) => (
          <li key={e.id}>
            <button type="button" className="quiet mini" onClick={() => add({ edition_id: e.id })}>
              Add
            </button>{' '}
            <span className="muted">Text:</span> {e.title}
          </li>
        ))}
        {!shownMarks.length && !shownDocs.length && !shownTexts.length && (
          <li className="muted">Nothing to add{q ? ' matches' : ''}.</li>
        )}
      </ul>
    </div>
  );
}
