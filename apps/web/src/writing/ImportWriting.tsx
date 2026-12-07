import { useState } from 'react';
import { DOCUMENT_KINDS, type DocumentKind, type Status } from '../local/store.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { KIND_LABELS } from './DocumentList.tsx';
import {
  IMPORT_ACCEPT,
  IMPORT_FORMATS,
  ImportError,
  type ParsedFile,
  parseFile,
  saveImported,
} from './importFiles.ts';

interface Row {
  key: string;
  file: File;
  parsed?: ParsedFile;
  error?: string;
  title: string;
  include: boolean;
}

const NEW_SERIES = '__new__';

/**
 * Bring in sermons, notes and series written elsewhere: choose files, check
 * the titles, choose what they are and (optionally) the series they belong
 * to, and import. Each file becomes a document you can edit, present and
 * sync like anything written here.
 */
export function ImportWriting({
  onDone,
  onCancel,
}: {
  onDone: (firstId: string | null) => void;
  onCancel: () => void;
}) {
  const { store } = useSession();
  const projects = useStoreQuery(() => store.study.projects(), []) ?? [];
  const [rows, setRows] = useState<Row[]>([]);
  const [kind, setKind] = useState<DocumentKind>('sermon');
  const [status, setStatus] = useState<Status>('complete');
  const [series, setSeries] = useState('');
  const [newSeries, setNewSeries] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const choose = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = [...files];
    setBusy('Reading files…');
    const next: Row[] = [];
    for (const file of list) {
      try {
        const parsed = await parseFile(file);
        next.push({ key: crypto.randomUUID(), file, parsed, title: parsed.title, include: true });
      } catch (err) {
        next.push({
          key: crypto.randomUUID(),
          file,
          title: file.name,
          include: false,
          error: err instanceof ImportError ? err.message : 'This file could not be read.',
        });
      }
    }
    // Files from a series folder usually sort by their names ("01 …", "02 …").
    next.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
    setRows((r) => [...r, ...next]);
    setBusy(null);
  };

  const ready = rows.filter((r) => r.include && r.parsed);
  const run = async () => {
    if (series === NEW_SERIES && !newSeries.trim()) return;
    setBusy('Importing…');
    let projectId: string | null = series || null;
    if (series === NEW_SERIES) projectId = await store.study.createProject(newSeries);
    let first: string | null = null;
    for (const [i, r] of ready.entries()) {
      setBusy(`Importing ${i + 1} of ${ready.length}…`);
      const parsed = { ...(r.parsed as ParsedFile), title: r.title.trim() || r.file.name };
      const id = await saveImported(store, parsed, kind, status);
      if (projectId) await store.study.setDocumentProject(id, projectId);
      first ??= id;
    }
    setBusy(null);
    onDone(first);
  };

  return (
    <section className="import" aria-label="Import your writing">
      <div className="search-head">
        <strong>Import your writing</strong>
        <button type="button" className="quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="muted small">
        Sermons, notes, articles or a whole series, from {IMPORT_FORMATS} files. Each file becomes a
        document of yours to edit, present and keep in sync. They stay private to your account.
      </p>
      <label className="file-pick">
        <input
          type="file"
          multiple
          accept={IMPORT_ACCEPT}
          onChange={(e) => {
            void choose(e.target.files);
            e.target.value = '';
          }}
        />
        <span>{rows.length ? 'Add more files…' : 'Choose files…'}</span>
      </label>

      {rows.length > 0 && (
        <>
          <ul className="import-list">
            {rows.map((r, i) => (
              <li key={r.key} className={r.error ? 'import-bad' : undefined}>
                <input
                  type="checkbox"
                  aria-label={`Import ${r.file.name}`}
                  checked={r.include}
                  disabled={!r.parsed}
                  onChange={(e) =>
                    setRows(rows.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))
                  }
                />
                <div>
                  {r.parsed ? (
                    <input
                      className="import-title"
                      aria-label="Title"
                      value={r.title}
                      maxLength={500}
                      onChange={(e) =>
                        setRows(rows.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))
                      }
                    />
                  ) : (
                    <strong>{r.file.name}</strong>
                  )}
                  <span className="muted small">
                    {r.error ?? `${r.file.name} · ${r.parsed?.words.toLocaleString()} words`}
                  </span>
                </div>
              </li>
            ))}
          </ul>

          <div className="import-options">
            <label>
              Import as{' '}
              <select value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>
                {DOCUMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status{' '}
              <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                <option value="complete">Complete (already written)</option>
                <option value="drafting">Drafting</option>
                <option value="idea">Idea</option>
              </select>
            </label>
            <label>
              Project{' '}
              <select value={series} onChange={(e) => setSeries(e.target.value)}>
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
                <option value={NEW_SERIES}>New sermon series…</option>
              </select>
            </label>
            {series === NEW_SERIES && (
              <input
                aria-label="New series name"
                placeholder="Series name, e.g. John: Signs and Glory"
                value={newSeries}
                maxLength={300}
                onChange={(e) => setNewSeries(e.target.value)}
              />
            )}
          </div>
          <button
            type="button"
            disabled={!!busy || ready.length === 0 || (series === NEW_SERIES && !newSeries.trim())}
            onClick={() => void run()}
          >
            Import {ready.length} {ready.length === 1 ? 'file' : 'files'}
          </button>
        </>
      )}
      {busy && <p className="muted small">{busy}</p>}
    </section>
  );
}
