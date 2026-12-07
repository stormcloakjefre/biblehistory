import { useState } from 'react';
import type { Edition } from '../api.ts';
import { EmptyState } from '../EmptyState.tsx';
import type { Mark, ReadingPosition } from '../local/study.ts';
import { useSession, useStoreQuery } from '../session.ts';

const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 1.5) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

/**
 * Highlights and bookmarks across the library, searchable and filtered by
 * colour or tag, with "Continue reading" on top. Read from this device's
 * own database, so it works offline.
 */
export function Marks({
  editions,
  editionId,
  onOpenMark,
  onOpenPosition,
  onClose,
}: {
  editions: Edition[];
  editionId: string | undefined;
  onOpenMark: (m: Mark) => void;
  onOpenPosition: (p: ReadingPosition) => void;
  onClose: () => void;
}) {
  const { store } = useSession();
  const [kind, setKind] = useState<'all' | 'highlight' | 'bookmark'>('all');
  const [text, setText] = useState('');
  const [styleId, setStyleId] = useState<string>();
  const [tag, setTag] = useState<string>();
  const [thisEdition, setThisEdition] = useState(false);
  const [colours, setColours] = useState(false);

  const filter = {
    kind: kind === 'all' ? undefined : kind,
    text,
    styleId,
    tag,
    editionId: thisEdition ? editionId : undefined,
  };
  const marks = useStoreQuery(
    () => store.study.marks(filter),
    [kind, text, styleId, tag, thisEdition, editionId],
  );
  const positions = useStoreQuery(() => store.study.positions(), []);
  const styles = useStoreQuery(() => store.study.styles(), []);
  const tags = useStoreQuery(() => store.study.tagNames(), []);
  const byId = new Map(editions.map((e) => [e.id, e]));
  const name = (id: string) => byId.get(id)?.abbreviation ?? byId.get(id)?.title ?? 'Edition';

  return (
    <div className="reader-text marks">
      <div className="search-head">
        <strong>Your highlights and bookmarks</strong>
        <button type="button" className="quiet" onClick={onClose}>
          Back to reading
        </button>
      </div>

      {positions && positions.filter((p) => byId.has(p.edition_id)).length > 0 && (
        <section aria-label="Continue reading" className="continue">
          <h4>Continue reading</h4>
          <ul>
            {positions
              .filter((p) => byId.has(p.edition_id))
              .slice(0, 5)
              .map((p) => (
                <li key={p.edition_id}>
                  <button type="button" className="hit" onClick={() => onOpenPosition(p)}>
                    <span className="hit-where">
                      <strong>{name(p.edition_id)}</strong> {byId.get(p.edition_id)?.title}
                    </span>
                    <span className="muted">
                      {ago(p.updated_at)}
                      {p.device_label ? ` · ${p.device_label}` : ''}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        </section>
      )}

      <div className="marks-filters">
        <input
          type="search"
          aria-label="Search highlights and bookmarks"
          placeholder="Search highlights, comments, tags…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <fieldset className="segmented" aria-label="Show">
          {(['all', 'highlight', 'bookmark'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : k === 'highlight' ? 'Highlights' : 'Bookmarks'}
            </button>
          ))}
        </fieldset>
        <fieldset className="swatches" aria-label="Colour">
          {styles?.map((s) => (
            <button
              key={s.id}
              type="button"
              className="swatch"
              aria-pressed={styleId === s.id}
              style={{ background: s.color }}
              title={s.name}
              aria-label={`Only ${s.name}`}
              onClick={() => setStyleId(styleId === s.id ? undefined : s.id)}
            />
          ))}
          <button type="button" className="quiet" onClick={() => setColours(!colours)}>
            {colours ? 'Done naming' : 'Name colours'}
          </button>
        </fieldset>
        {tags && tags.length > 0 && (
          <select
            aria-label="Tag"
            value={tag ?? ''}
            onChange={(e) => setTag(e.target.value || undefined)}
          >
            <option value="">All tags</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={thisEdition}
            onChange={(e) => setThisEdition(e.target.checked)}
          />
          This edition only
        </label>
      </div>

      {colours && (
        <ul className="colour-names">
          {styles?.map((s) => (
            <li key={s.id}>
              <span className="swatch" style={{ background: s.color }} />
              <input
                aria-label={`Name for ${s.color}`}
                defaultValue={s.name}
                maxLength={60}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  const taken = styles.some((o) => o.id !== s.id && o.name === v);
                  if (v && v !== s.name && !taken) void store.study.updateStyle(s.id, { name: v });
                  else e.target.value = s.name;
                }}
              />
            </li>
          ))}
        </ul>
      )}

      {marks === undefined ? null : marks.length === 0 ? (
        text || styleId || tag ? (
          <p className="muted">Nothing matches.</p>
        ) : (
          <EmptyState title="Nothing marked yet">
            Select text in the reader to highlight or bookmark it.
          </EmptyState>
        )
      ) : (
        <ol className="hits">
          {marks.map((m) => (
            <li key={m.id}>
              <button type="button" className="hit mark-hit" onClick={() => onOpenMark(m)}>
                <span className="hit-where">
                  {m.kind === 'highlight' ? (
                    <span
                      className="swatch small"
                      style={{ background: m.color ?? 'var(--line)' }}
                    />
                  ) : (
                    <span className="ribbon-icon" aria-hidden>
                      ▮
                    </span>
                  )}
                  <strong>{m.label || name(m.edition_id)}</strong>
                  {m.status === 'needs_review' && <span className="badge">needs review</span>}
                  <span className="muted"> {ago(m.updated_at)}</span>
                </span>
                <span className="hit-text">
                  {m.kind === 'bookmark' ? m.title : `“${m.exact.replace(/\n/g, ' ')}”`}
                </span>
                {m.comment && <span className="mark-comment">{m.comment}</span>}
                {m.tags.length > 0 && (
                  <span className="mark-tags">
                    {m.tags.map((t) => (
                      <span key={t} className="tag">
                        {t}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
