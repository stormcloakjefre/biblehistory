import { Check } from 'lucide-react';
import { useState } from 'react';
import type { Edition } from '../api.ts';
import { PanelHeader } from '../PanelHeader.tsx';

/** A cover's colour, by what kind of work it is. */
const SHELVES: Record<string, { tone: string }> = {
  'My uploads': { tone: 'upload' },
  Scripture: { tone: 'scripture' },
  'Church Fathers': { tone: 'fathers' },
  Commentaries: { tone: 'commentary' },
  'Theology and devotion': { tone: 'theology' },
  Other: { tone: 'other' },
};

/**
 * The library as a shelf of covers, grouped by kind. A book whose source has
 * a cover picture shows it; the rest have a drawn cover (title, author and a
 * colour for the kind of work), which also shows while a picture loads, and
 * stays if it cannot (offline, say).
 */
export function Library({
  groups,
  editionId,
  downloaded,
  onOpen,
  onClose,
}: {
  groups: [string, Edition[]][];
  editionId: string | undefined;
  downloaded: Set<string>;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState('');
  /** Covers that could not be loaded: these keep the drawn cover. */
  const [noPicture, setNoPicture] = useState<Set<string>>(() => new Set());
  const needle = filter.trim().toLowerCase();
  // Uploads last on the shelf; in the edition list they come first.
  const ordered = [
    ...groups.filter(([name]) => name !== 'My uploads'),
    ...groups.filter(([name]) => name === 'My uploads'),
  ];
  const shown = ordered
    .map(
      ([name, list]) =>
        [
          name,
          list.filter(
            (e) =>
              !needle ||
              [e.title, e.abbreviation, e.author, e.work_title]
                .filter(Boolean)
                .some((t) => (t as string).toLowerCase().includes(needle)),
          ),
        ] as [string, Edition[]],
    )
    .filter(([, list]) => list.length > 0);
  const count = groups.reduce((n, [, list]) => n + list.length, 0);

  return (
    <div className="reader-text library">
      <PanelHeader title="Library" onClose={onClose}>
        <input
          type="search"
          className="library-filter"
          placeholder={`Filter ${count} ${count === 1 ? 'book' : 'books'}`}
          aria-label="Filter the library"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </PanelHeader>
      {shown.length === 0 && <p className="muted">Nothing in the library matches “{filter}”.</p>}
      {shown.map(([name, list]) => {
        const shelf = SHELVES[name] ?? { tone: 'other' };
        return (
          <section key={name} className="shelf-row" aria-label={name}>
            <h3>{name}</h3>
            <ul className="covers">
              {list.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className="cover-button"
                    aria-current={e.id === editionId ? 'true' : undefined}
                    onClick={() => onOpen(e.id)}
                  >
                    <span
                      className="cover"
                      data-tone={shelf.tone}
                      data-variant={variant(e.title)}
                      aria-hidden="true"
                    >
                      {e.abbreviation && <span className="cover-kind">{e.abbreviation}</span>}
                      <span className="cover-title">{coverTitle(e)}</span>
                      <span className="cover-rule" />
                      {e.author && <span className="cover-author">{e.author}</span>}
                      {e.has_cover && !noPicture.has(e.id) && (
                        <img
                          className="cover-image"
                          src={`/api/library/editions/${e.id}/cover`}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={() => setNoPicture((s) => new Set(s).add(e.id))}
                        />
                      )}
                      {downloaded.has(e.id) && (
                        <span className="cover-offline" title="Downloaded for offline reading">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </span>
                    <span className="cover-caption">
                      <span className="cover-name">{e.title}</span>
                      <span className="muted">
                        {e.id === editionId
                          ? 'Reading now'
                          : [e.author, e.language !== 'en' ? e.language.toUpperCase() : null]
                              .filter(Boolean)
                              .join(' · ')}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Bibles share a work title ("The Holy Bible"): their covers name the translation. */
function coverTitle(e: Edition) {
  if (e.work_kind === 'scripture' && !e.uploaded) return e.title.replace(/\s*\([^)]*\)\s*$/, '');
  return e.work_title || e.title;
}

/** A shade for the cover, the same for a title every time. */
function variant(title: string) {
  let h = 0;
  for (const c of title) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return h % 4;
}
