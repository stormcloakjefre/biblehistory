/**
 * Checking text against the page (milestone 3.3): one passage at a time,
 * beside the part of the original page it was read from. The text can be
 * corrected there; every earlier wording is kept, and highlights and
 * citations over it are found again in the corrected text (the server
 * re-anchors them; any over words that changed are flagged for review).
 */
import { codePointLength, type LineBox } from '@rlw/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  correctPassage,
  fetchPassageRevisions,
  fetchPassages,
  type Passage,
  type PassageRevision,
} from '../api.ts';
import { useSession } from '../session.ts';
import { openPdf } from './PageView.tsx';

const REASONS: Record<PassageRevision['reason'], string> = {
  reingest: 'read again from the file',
  ocr_correction: 'as recognised',
  user_correction: 'before a correction',
};

const STATUS: Record<NonNullable<Passage['text_status']>, string> = {
  as_ingested: 'As read from the file',
  ocr_unreviewed: 'Recognised from a scan, not checked',
  user_corrected: 'Corrected by you',
  verified: 'Checked against the page',
};

export function CheckText({
  editionId,
  sectionId,
  startAt,
  onChanged,
  onClose,
}: {
  editionId: string;
  sectionId: string;
  /** The passage to start at; otherwise the first one not yet checked. */
  startAt?: string | null;
  /** A passage's text or status changed: reload the section. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const { store } = useSession();
  // Always the server's copy: it has the page positions, and corrections go there.
  const [data, setData] = useState<{
    passages: Passage[];
    sizes: Record<string, [number, number]>;
  } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload refetches
  useEffect(() => {
    let alive = true;
    fetchPassages(editionId, sectionId).then(
      (r) => alive && setData({ passages: r.passages, sizes: r.page_sizes ?? {} }),
      () => alive && setLoadError(true),
    );
    return () => {
      alive = false;
    };
  }, [editionId, sectionId, reload]);
  const passages = data?.passages ?? [];
  const sizes = data?.sizes ?? {};
  const checkable = useMemo(() => passages.filter((p) => p.geometry?.length), [passages]);
  const [chosen, setId] = useState<string | null>(startAt ?? null);
  const id =
    (chosen && checkable.find((p) => p.id === chosen)?.id) ??
    checkable.find((p) => p.text_status === 'ocr_unreviewed')?.id ??
    checkable[0]?.id ??
    null;
  const passage = checkable.find((p) => p.id === id);
  const [text, setText] = useState(passage?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<PassageRevision[] | null>(null);

  // A new passage (or a new version of it): start from its current text.
  const version = passage?.text_version;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the passage or its version changes
  useEffect(() => {
    setText(passage?.text ?? '');
    setRevisions(null);
  }, [id, version]);

  if (loadError)
    return (
      <div className="check-text">
        <p className="muted">Checking the text needs a connection to the server.</p>
        <button type="button" onClick={onClose}>
          Back to the text
        </button>
      </div>
    );
  if (!data) return <p className="muted page-note">Opening the passages…</p>;
  if (checkable.length === 0)
    return (
      <div className="check-text">
        <p className="muted">
          This section has no page positions to check against. Upload the file again to check it.
        </p>
        <button type="button" onClick={onClose}>
          Back to the text
        </button>
      </div>
    );
  if (!passage) return null;

  const index = checkable.indexOf(passage);
  const unchecked = checkable.filter((p) => p.text_status === 'ocr_unreviewed').length;
  const changed = text.normalize('NFC') !== passage.text;
  const next = () => {
    const after = [...checkable.slice(index + 1), ...checkable.slice(0, index)];
    const n = after.find((p) => p.text_status === 'ocr_unreviewed') ?? checkable[index + 1];
    if (n) setId(n.id);
    setMessage(null);
  };

  const save = async (checked: boolean) => {
    setBusy(true);
    setMessage(null);
    // Stay on this passage once it is no longer the first unchecked one.
    setId(passage.id);
    try {
      const r = await correctPassage(passage.id, {
        text: text.normalize('NFC'),
        text_version: passage.text_version,
        checked,
      });
      const marks = [
        r.moved > 0 && `${r.moved} ${r.moved === 1 ? 'mark moved' : 'marks moved'} with the text`,
        r.needs_review > 0 &&
          `${r.needs_review} over changed words ${r.needs_review === 1 ? 'needs' : 'need'} you to look (Marks)`,
      ].filter(Boolean);
      setMessage(
        `${changed ? 'Correction saved' : 'Marked as checked'}${marks.length ? `; ${marks.join('; ')}` : ''}.`,
      );
      // Moved marks reach this device with the next sync.
      store.localChange();
      setReload((n) => n + 1);
      onChanged();
    } catch (e) {
      setMessage(
        e instanceof ApiError && e.status === 409
          ? 'This passage was changed elsewhere; it has been reloaded. Check it again.'
          : e instanceof ApiError && e.status === 403
            ? 'Only books you uploaded can be corrected.'
            : 'Not saved: the server could not be reached.',
      );
      if (e instanceof ApiError && e.status === 409) setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="check-text">
      <div className="check-head">
        <strong>Check the text</strong>
        <span className="muted">
          Passage {index + 1} of {checkable.length}
          {unchecked > 0 ? ` · ${unchecked} not yet checked` : ' · all checked'}
        </span>
        <span className="spacer" />
        <button type="button" className="quiet" onClick={onClose}>
          Back to the text
        </button>
      </div>
      <div className="check-body">
        <PageCrop editionId={editionId} lines={passage.geometry ?? []} sizes={sizes} />
        <div className="check-edit">
          <p className="muted check-status">
            {STATUS[passage.text_status ?? 'as_ingested']}
            {passage.text_status === 'ocr_unreviewed' && passage.ocr_confidence != null
              ? ` · ${Math.round(passage.ocr_confidence * 100)}% confident`
              : ''}
          </p>
          <textarea
            aria-label="Text of the passage"
            value={text}
            rows={Math.min(14, Math.max(4, Math.ceil(codePointLength(text) / 60)))}
            lang="und"
            spellCheck
            onChange={(e) => setText(e.target.value)}
          />
          <div className="check-actions">
            <button type="button" disabled={busy} onClick={() => void save(true)}>
              {changed ? 'Save correction' : 'Matches the page'}
            </button>
            {changed && (
              <button type="button" className="quiet" onClick={() => setText(passage.text)}>
                Undo changes
              </button>
            )}
            <span className="spacer" />
            <button
              type="button"
              className="quiet"
              onClick={() => setId(checkable[index - 1]?.id ?? id)}
              disabled={index === 0}
            >
              Previous
            </button>
            <button type="button" className="quiet" onClick={next}>
              Next to check
            </button>
          </div>
          {message && (
            <p className="check-message" role="status">
              {message}
            </p>
          )}
          <details
            className="check-history"
            onToggle={(e) => {
              if ((e.target as HTMLDetailsElement).open && !revisions)
                fetchPassageRevisions(passage.id).then(setRevisions, () => setRevisions([]));
            }}
          >
            <summary>Earlier wordings</summary>
            {revisions === null ? (
              <p className="muted">Loading…</p>
            ) : revisions.length === 0 ? (
              <p className="muted">None: this is the text as first read.</p>
            ) : (
              <ol>
                {revisions.map((r) => (
                  <li key={r.text_version}>
                    <span className="muted">
                      {new Date(r.created_at).toLocaleString()} · {REASONS[r.reason]}
                    </span>
                    <blockquote>{r.text}</blockquote>
                    <button type="button" className="quiet" onClick={() => setText(r.text)}>
                      Use this wording
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </details>
        </div>
      </div>
    </div>
  );
}

/** The part of the original page a passage's lines are on, drawn by pdf.js. */
function PageCrop({
  editionId,
  lines,
  sizes,
}: {
  editionId: string;
  lines: LineBox[];
  sizes: Record<string, [number, number]>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  // The first page the passage is on, and the lines' box there with a margin.
  const page = lines[0]?.page_index ?? 0;
  const crop = useMemo(() => {
    const on = lines.filter((l) => l.page_index === page);
    const [pw, ph] = sizes[page] ?? [612, 792];
    const x0 = Math.max(0, Math.min(...on.map((l) => l.bbox[0])) - 12);
    const y0 = Math.max(0, Math.min(...on.map((l) => l.bbox[1])) - 10);
    const x1 = Math.min(pw, Math.max(...on.map((l) => l.bbox[0] + l.bbox[2])) + 12);
    const y1 = Math.min(ph, Math.max(...on.map((l) => l.bbox[1] + l.bbox[3])) + 10);
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }, [lines, page, sizes]);
  const more = new Set(lines.map((l) => l.page_index)).size > 1;

  useEffect(() => {
    let alive = true;
    let task: { cancel(): void } | null = null;
    setFailed(false);
    openPdf(editionId)
      .then((pdf) => pdf.getPage(page + 1))
      .then((p) => {
        const c = canvas.current;
        const width = box.current?.clientWidth || 480;
        if (!alive || !c) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const scale = Math.min(4, width / crop.w);
        const viewport = p.getViewport({
          scale: scale * dpr,
          offsetX: -crop.x * scale * dpr,
          offsetY: -crop.y * scale * dpr,
        });
        c.width = Math.floor(crop.w * scale * dpr);
        c.height = Math.floor(crop.h * scale * dpr);
        c.style.width = `${crop.w * scale}px`;
        const t = p.render({ canvas: c, viewport });
        task = t;
        t.promise.catch(() => {});
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      task?.cancel();
    };
  }, [editionId, page, crop]);

  return (
    <figure className="check-crop" ref={box}>
      {failed ? (
        <p className="muted">The original page needs a connection to the server.</p>
      ) : (
        <canvas ref={canvas} aria-label="The passage on the original page" />
      )}
      {more && <figcaption className="muted">Continues on the next page.</figcaption>}
    </figure>
  );
}
