import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  deleteUpload,
  fetchShelf,
  NetworkError,
  type Shelf as ShelfData,
  sendUpload,
  type Upload,
  type UploadDetails,
  UploadFailed,
  updateUpload,
} from '../api.ts';

const KINDS: [string, string][] = [
  ['theology', 'Theology and devotion'],
  ['commentary', 'Commentary'],
  ['patristic', 'Church Fathers'],
  ['history', 'History'],
  ['liturgy', 'Liturgy'],
  ['reference', 'Reference'],
  ['other', 'Other'],
];
const FORMAT: Record<string, string> = {
  pdf_text: 'PDF',
  pdf_scanned: 'Scanned PDF',
  epub: 'EPUB',
  html: 'HTML',
  text: 'Text',
};
const RIGHTS: Record<string, string> = {
  personal_copy: 'My own copy',
  public_domain: 'Public domain',
  open_license: 'Open licence',
};

const size = (bytes: number) =>
  bytes === 0
    ? '0 KB'
    : bytes < 1e6
      ? `${Math.max(1, Math.round(bytes / 1e3))} KB`
      : bytes < 1e9
        ? `${(bytes / 1e6).toFixed(1)} MB`
        : `${(bytes / 1e9).toFixed(2)} GB`;

const blank: UploadDetails = {
  kind: 'theology',
  language: 'en',
  rights: 'personal_copy',
  exclude_ai: false,
};

/**
 * Your shelf: books and papers you upload for yourself. They are private to
 * your account, open in the reader like the shared library (highlights,
 * search, downloads for offline), and count against your storage.
 */
export function Shelf({
  onOpen,
  onChanged,
  onClose,
  offline,
}: {
  onOpen: (editionId: string) => void;
  onChanged: () => void;
  onClose: () => void;
  offline: boolean;
}) {
  const [shelf, setShelf] = useState<ShelfData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [details, setDetails] = useState<UploadDetails>(blank);
  const [progress, setProgress] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const wasReading = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      const next = await fetchShelf();
      setShelf(next);
      // An upload that has just finished reading: the reader's list needs it.
      const reading = new Set(
        next.uploads.filter((u) => u.status === 'ingesting').map((u) => u.id),
      );
      if ([...wasReading.current].some((id) => !reading.has(id))) onChanged();
      wasReading.current = reading;
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? 'Your shelf needs a connection. Uploads you downloaded still open offline.'
          : 'Your shelf could not be loaded.',
      );
    }
  }, [onChanged]);

  useEffect(() => {
    void load();
  }, [load]);
  // While a file is being read, look again every few seconds.
  const reading = shelf?.uploads.some((u) => u.status === 'ingesting');
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [reading, load]);

  const set = (patch: Partial<UploadDetails>) => setDetails({ ...details, ...patch });
  const rightsMissing =
    (details.rights === 'public_domain' && !details.basis?.trim()) ||
    (details.rights === 'open_license' &&
      !(
        details.license_name?.trim() &&
        details.license_url?.trim() &&
        details.attribution?.trim()
      ));

  const send = async () => {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      await sendUpload(file, details, setProgress);
      setFile(null);
      setDetails(blank);
      await load();
    } catch (err) {
      if (err instanceof UploadFailed) {
        setError(
          err.code === 'already_uploaded'
            ? 'This file is already on your shelf.'
            : err.code === 'quota_exceeded'
              ? 'There is not enough room left in your storage for this file. Delete an upload, or ask for more space.'
              : err.code === 'unsupported_format'
                ? (err.detail ?? 'This kind of file cannot be uploaded.')
                : err.status === 413
                  ? 'This file is too large (300 MB at most).'
                  : 'The upload was refused. Check the details and try again.',
        );
      } else setError('The upload did not reach the server. Check your connection and try again.');
    } finally {
      setProgress(null);
    }
  };

  const remove = async (u: Upload) => {
    if (
      !window.confirm(
        `Delete “${u.title}” from your shelf? Your highlights and bookmarks in it are deleted too.`,
      )
    )
      return;
    try {
      await deleteUpload(u.id);
      await load();
      onChanged();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'cited_in_writing'
          ? 'Your writing cites this upload, so it cannot be deleted yet.'
          : 'It could not be deleted. Try again.',
      );
    }
  };

  const used = shelf ? shelf.used / Math.max(1, shelf.quota) : 0;

  return (
    <div className="reader-text shelf">
      <div className="search-head">
        <strong>Your shelf</strong>
        <button type="button" className="quiet" onClick={onClose}>
          Back to reading
        </button>
      </div>
      <p className="muted small">
        Books and papers you upload for yourself: a PDF (a scan is read with text recognition), an
        EPUB, HTML or a plain-text file. They are private to your account and open in the reader
        like the rest of the library. Your own sermons and notes in Word go under Writing → Import
        instead.
      </p>
      {error && <p className="reader-notice">{error}</p>}

      <section className="shelf-form" aria-label="Upload a file">
        <label className="file-pick">
          <input
            type="file"
            accept=".pdf,.epub,.html,.htm,.xhtml,.txt,.md"
            disabled={offline || progress !== null}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f) set({ title: '' });
              e.target.value = '';
            }}
          />
          <span>{file ? 'Choose another file…' : 'Choose a file to upload…'}</span>
        </label>
        {file && (
          <>
            <p className="small">
              <strong>{file.name}</strong> <span className="muted">{size(file.size)}</span>
            </p>
            <div className="shelf-fields">
              <label>
                Title
                <input
                  placeholder="From the file, if it has one"
                  value={details.title ?? ''}
                  maxLength={500}
                  onChange={(e) => set({ title: e.target.value })}
                />
              </label>
              <label>
                Author
                <input
                  placeholder="From the file, if it has one"
                  value={details.author ?? ''}
                  maxLength={300}
                  onChange={(e) => set({ author: e.target.value })}
                />
              </label>
              <label>
                Shelf
                <select value={details.kind} onChange={(e) => set({ kind: e.target.value })}>
                  {KINDS.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Language
                <select
                  value={details.language}
                  onChange={(e) => set({ language: e.target.value as 'en' | 'other' })}
                >
                  <option value="en">English</option>
                  <option value="other">Another language</option>
                </select>
              </label>
            </div>

            <fieldset className="shelf-rights">
              <legend>What is this copy? (required)</legend>
              <label>
                <input
                  type="radio"
                  name="rights"
                  checked={details.rights === 'personal_copy'}
                  onChange={() => set({ rights: 'personal_copy' })}
                />{' '}
                My own copy, for my private study. It stays on my shelf only.
              </label>
              <label>
                <input
                  type="radio"
                  name="rights"
                  checked={details.rights === 'public_domain'}
                  onChange={() => set({ rights: 'public_domain' })}
                />{' '}
                Public domain
              </label>
              {details.rights === 'public_domain' && (
                <input
                  aria-label="Why it is public domain"
                  placeholder="Why, e.g. “Published in 1885; author died 1892”"
                  value={details.basis ?? ''}
                  maxLength={1000}
                  onChange={(e) => set({ basis: e.target.value })}
                />
              )}
              <label>
                <input
                  type="radio"
                  name="rights"
                  checked={details.rights === 'open_license'}
                  onChange={() => set({ rights: 'open_license' })}
                />{' '}
                Under an open licence (e.g. Creative Commons)
              </label>
              {details.rights === 'open_license' && (
                <div className="shelf-fields">
                  <input
                    aria-label="Licence name"
                    placeholder="Licence, e.g. CC BY 4.0"
                    value={details.license_name ?? ''}
                    maxLength={100}
                    onChange={(e) => set({ license_name: e.target.value })}
                  />
                  <input
                    aria-label="Licence link"
                    placeholder="Link to the licence"
                    type="url"
                    value={details.license_url ?? ''}
                    maxLength={500}
                    onChange={(e) => set({ license_url: e.target.value })}
                  />
                  <input
                    aria-label="Credit line"
                    placeholder="Credit line the licence asks for"
                    value={details.attribution ?? ''}
                    maxLength={1000}
                    onChange={(e) => set({ attribution: e.target.value })}
                  />
                </div>
              )}
              <p className="muted small">
                Upload only what you have the right to keep a copy of. Books with DRM cannot be
                uploaded.
              </p>
            </fieldset>
            <label className="small">
              <input
                type="checkbox"
                checked={details.exclude_ai}
                onChange={(e) => set({ exclude_ai: e.target.checked })}
              />{' '}
              Never send excerpts of this to the AI assistant
            </label>
            <div>
              <button
                type="button"
                disabled={offline || progress !== null || rightsMissing}
                onClick={() => void send()}
              >
                {progress === null ? 'Upload' : `Uploading… ${Math.round(progress * 100)}%`}
              </button>
            </div>
          </>
        )}
      </section>

      {shelf && (
        <section>
          <h4>
            {shelf.uploads.length} upload{shelf.uploads.length === 1 ? '' : 's'} ·{' '}
            {size(shelf.used)} of {size(shelf.quota)} used
          </h4>
          <div className="quota" aria-hidden="true">
            <div className="quota-fill" style={{ width: `${Math.min(100, used * 100)}%` }} />
          </div>
          <ul className="dl-list shelf-list">
            {shelf.uploads.map((u) => (
              <li key={u.id} className="shelf-item">
                {editing === u.id ? (
                  <EditUpload
                    upload={u}
                    onDone={async () => {
                      setEditing(null);
                      await load();
                      onChanged();
                    }}
                  />
                ) : (
                  <>
                    <div>
                      <strong>{u.title}</strong>
                      {u.author && <span className="muted"> · {u.author}</span>}
                      <div className="muted small">
                        {FORMAT[u.format] ?? u.format} · {size(u.bytes)} ·{' '}
                        {RIGHTS[u.license_status] ?? u.license_status}
                        {u.exclude_from_ai && ' · not sent to AI'}
                      </div>
                      {u.status === 'ingesting' && (
                        <div className="small">
                          {u.ocr?.status === 'queued'
                            ? 'A scan: waiting for text recognition…'
                            : u.ocr
                              ? `Reading the scan with text recognition${u.ocr.pages ? `: ${u.ocr.done ?? 0} of ${u.ocr.pages} pages` : '…'}`
                              : 'Reading the file…'}
                        </div>
                      )}
                      {u.status === 'ready' && u.ocr?.confidence != null && (
                        <div className="small muted">
                          Read by text recognition, {Math.round(u.ocr.confidence * 100)}% confident
                          overall. Uncertain passages are marked; check quotations against the page.
                        </div>
                      )}
                      {u.status === 'failed' && (
                        <div className="small shelf-failed">
                          Could not be read: {u.error ?? 'unknown problem'}
                        </div>
                      )}
                    </div>
                    <span className="dl-actions">
                      {u.status === 'ready' && (
                        <button type="button" onClick={() => onOpen(u.id)}>
                          Open
                        </button>
                      )}
                      <button
                        type="button"
                        className="quiet"
                        disabled={offline}
                        onClick={() => setEditing(u.id)}
                      >
                        Edit
                      </button>
                      <a className="quiet button-link" href={`/api/uploads/${u.id}/original`}>
                        File
                      </a>
                      <button
                        type="button"
                        className="quiet"
                        disabled={offline || u.status === 'ingesting'}
                        onClick={() => void remove(u)}
                      >
                        Delete
                      </button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function EditUpload({ upload, onDone }: { upload: Upload; onDone: () => void }) {
  const [title, setTitle] = useState(upload.title);
  const [author, setAuthor] = useState(upload.author ?? '');
  const [kind, setKind] = useState(upload.kind);
  const [noAi, setNoAi] = useState(upload.exclude_from_ai);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await updateUpload(upload.id, {
        title: title.trim() || upload.title,
        author: author.trim() || null,
        kind,
        exclude_from_ai: noAi,
      });
    } finally {
      setBusy(false);
      onDone();
    }
  };
  return (
    <div className="shelf-edit">
      <div className="shelf-fields">
        <label>
          Title
          <input value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Author
          <input value={author} maxLength={300} onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <label>
          Shelf
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="small">
        <input type="checkbox" checked={noAi} onChange={(e) => setNoAi(e.target.checked)} /> Never
        send excerpts of this to the AI assistant
      </label>
      <div>
        <button type="button" disabled={busy} onClick={() => void save()}>
          Save
        </button>{' '}
        <button type="button" className="quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
