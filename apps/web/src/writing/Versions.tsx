import type { Editor } from '@tiptap/react';
import { useCallback, useEffect, useState } from 'react';
import {
  fetchRevision,
  fetchRevisions,
  NetworkError,
  type Revision,
  saveRevision,
} from '../api.ts';
import { useSession } from '../session.ts';

const REASON: Record<Revision['reason'], string> = {
  autosnapshot: 'Automatic',
  manual: 'Saved',
  before_restore: 'Before a restore',
  before_merge: 'Before merging another device’s edits',
  before_ai_accept: 'Before an AI suggestion',
  import: 'Imported',
};

const explain = (err: unknown) =>
  err instanceof NetworkError
    ? 'Versions are kept on the server: connect to see or save them. Your writing is safe on this device.'
    : 'Versions could not be loaded.';

/**
 * Earlier versions of this document, kept on the server: automatically every
 * few minutes of writing, before a merge or a restore, and whenever "Save
 * version" is used. Restoring puts the old text into the editor as a normal
 * edit (so it syncs and merges like typing), after the server keeps the
 * current text, so a restore can be undone the same way.
 */
export function Versions({
  docId,
  editor,
  onClose,
}: {
  docId: string;
  editor: Editor;
  onClose: () => void;
}) {
  const { sync } = useSession();
  const [list, setList] = useState<Revision[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; text: string; content: object } | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      // Send this device's latest text first, so the list and a new version include it.
      await sync.syncNow();
      setList(await fetchRevisions(docId));
      setError(null);
    } catch (err) {
      setError(explain(err));
    }
  }, [docId, sync]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      await sync.syncNow();
      await saveRevision(docId, 'manual', label.trim() || undefined);
      setLabel('');
      await load();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  const show = async (r: Revision) => {
    if (open?.id === r.id) return setOpen(null);
    try {
      const v = await fetchRevision(docId, r.id);
      setOpen({ id: r.id, text: v.content_text, content: v.content });
    } catch (err) {
      setError(explain(err));
    }
  };

  const restore = async () => {
    if (!open) return;
    if (
      !window.confirm(
        'Replace the current text with this version? The current text is kept as a version.',
      )
    )
      return;
    setBusy(true);
    try {
      await sync.syncNow();
      await saveRevision(docId, 'before_restore');
      editor.commands.setContent(open.content);
      setOpen(null);
      await load();
      onClose();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="versions" aria-label="Versions">
      <div className="versions-head">
        <strong>Versions</strong>
        <span className="spacer" />
        <button type="button" className="quiet" onClick={onClose} aria-label="Close versions">
          ×
        </button>
      </div>
      <div className="versions-save">
        <input
          placeholder="Name this version (optional)"
          aria-label="Version name"
          value={label}
          maxLength={200}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button type="button" disabled={busy} onClick={save}>
          Save version
        </button>
      </div>
      {error && <p className="muted small">{error}</p>}
      {list && list.length === 0 && (
        <p className="muted small">
          No earlier versions yet. They are kept automatically as you write.
        </p>
      )}
      <ol className="versions-list">
        {list?.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className="version"
              aria-expanded={open?.id === r.id}
              onClick={() => void show(r)}
            >
              <span>
                <strong>{r.label ?? REASON[r.reason] ?? r.reason}</strong>{' '}
                <span className="muted">
                  {new Date(r.created_at).toLocaleString()} · {r.words} words
                </span>
              </span>
              {open?.id !== r.id && r.preview && (
                <span className="muted small version-preview">{r.preview}</span>
              )}
            </button>
            {open?.id === r.id && (
              <div className="version-open">
                <div className="version-text">
                  {open.text.split('\n').map((line, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines of a fixed text
                    <p key={i}>{line}</p>
                  ))}
                </div>
                <button type="button" disabled={busy} onClick={restore}>
                  Restore this version
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
