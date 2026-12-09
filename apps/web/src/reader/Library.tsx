import { Check, LayoutGrid, List } from 'lucide-react';
import { useState } from 'react';
import type { Edition } from '../api.ts';
import { PanelHeader } from '../PanelHeader.tsx';

/**
 * Shelves in the order the library shows them, each with its cover colour.
 * The shelf names come from the importer (packages/importers/src/shelves.ts);
 * the last few are for books imported before shelves existed.
 */
const SHELVES: [string, string][] = [
  ['My uploads', 'upload'],
  ['Scripture', 'scripture'],
  ['Ante-Nicene Fathers', 'fathers'],
  ['Nicene and Later Fathers', 'fathers'],
  ['Church History', 'history'],
  ['Commentaries', 'commentary'],
  ['Theology', 'theology'],
  ['Devotional and Sermons', 'devotion'],
  ['Biography and Missions', 'biography'],
  ['Revival and Pentecostal', 'revival'],
  ['Church Fathers', 'fathers'],
  ['Theology and devotion', 'theology'],
  ['Other', 'other'],
];
const TONE = new Map(SHELVES);
/** Before the importer has given a book its shelf: by the kind of work. */
const BY_KIND: Record<string, string> = {
  scripture: 'Scripture',
  patristic: 'Church Fathers',
  commentary: 'Commentaries',
  theology: 'Theology and devotion',
};

const shelfName = (e: Edition) =>
  e.uploaded ? 'My uploads' : (e.shelf ?? BY_KIND[e.work_kind] ?? 'Other');

/** The library's books on their shelves, in shelf order (empty shelves left out). */
export function shelvesOf(editions: Edition[]): [string, Edition[]][] {
  const byShelf = new Map<string, Edition[]>(SHELVES.map(([name]) => [name, []]));
  for (const e of editions) {
    const name = shelfName(e);
    if (!byShelf.has(name)) byShelf.set(name, []);
    byShelf.get(name)?.push(e);
  }
  return [...byShelf].filter(([, list]) => list.length > 0);
}

/** A single book, or the volumes of one multi-volume work shown as one stack. */
type Item = { book: Edition } | { series: string; volumes: Edition[] };

const volumeNumber = (e: Edition) => Number.parseInt(e.volume ?? '', 10) || 0;

/** Books sharing a series (two or more on the shelf) become one stack, where the first stood. */
function stack(list: Edition[]): Item[] {
  const counts = new Map<string, number>();
  for (const e of list) if (e.series) counts.set(e.series, (counts.get(e.series) ?? 0) + 1);
  const items: Item[] = [];
  const stacks = new Map<string, Edition[]>();
  for (const e of list) {
    if (e.series && (counts.get(e.series) ?? 0) > 1) {
      let volumes = stacks.get(e.series);
      if (!volumes) {
        volumes = [];
        stacks.set(e.series, volumes);
        items.push({ series: e.series, volumes });
      }
      volumes.push(e);
    } else items.push({ book: e });
  }
  for (const volumes of stacks.values()) volumes.sort((a, b) => volumeNumber(a) - volumeNumber(b));
  return items;
}

const VIEW_KEY = 'rlw:library-view';
type View = 'covers' | 'list';
type SortKey = 'title' | 'author' | 'shelf' | 'language' | 'date';

/**
 * The library as shelves of covers, by subject. A multi-volume work stands as
 * one stack that opens to show its volumes. A book whose source has a cover
 * picture shows it; the rest have a drawn cover (title, author and a colour
 * for the shelf), which also shows while a picture loads, and stays if it
 * cannot (offline, say). A list view, sortable by column, is the other way in.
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
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'covers';
    } catch {
      return 'covers';
    }
  });
  const choose = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };
  /** The stack that is open, as "shelf/series". */
  const [open, setOpen] = useState<string | null>(null);
  /** Covers that could not be loaded: these keep the drawn cover. */
  const [noPicture, setNoPicture] = useState<Set<string>>(() => new Set());
  const needle = filter.trim().toLowerCase();
  // Uploads last on the shelf; in the edition list they come first.
  const ordered = [
    ...groups.filter(([name]) => name !== 'My uploads'),
    ...groups.filter(([name]) => name === 'My uploads'),
  ];
  const matches = (e: Edition) =>
    !needle ||
    [e.title, e.abbreviation, e.author, e.work_title, e.series, e.date_display]
      .filter(Boolean)
      .some((t) => (t as string).toLowerCase().includes(needle));
  const shown = ordered
    .map(([name, list]) => [name, list.filter(matches)] as [string, Edition[]])
    .filter(([, list]) => list.length > 0);
  const count = groups.reduce((n, [, list]) => n + list.length, 0);

  const cover = (e: Edition, tone: string, label?: string | null) => (
    <span className="cover" data-tone={tone} data-variant={variant(e.title)} aria-hidden="true">
      {(label ?? e.abbreviation) && <span className="cover-kind">{label ?? e.abbreviation}</span>}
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
  );

  const book = (e: Edition, tone: string) => (
    <li key={e.id}>
      <button
        type="button"
        className="cover-button"
        aria-current={e.id === editionId ? 'true' : undefined}
        onClick={() => onOpen(e.id)}
      >
        {cover(e, tone)}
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
  );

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
        <fieldset className="library-view segmented">
          <legend className="visually-hidden">Show the library as</legend>
          <button
            type="button"
            className="quiet icon-button"
            aria-pressed={view === 'covers'}
            aria-label="Covers"
            title="Covers"
            onClick={() => choose('covers')}
          >
            <LayoutGrid size={16} />
          </button>
          <button
            type="button"
            className="quiet icon-button"
            aria-pressed={view === 'list'}
            aria-label="List"
            title="List"
            onClick={() => choose('list')}
          >
            <List size={16} />
          </button>
        </fieldset>
      </PanelHeader>
      {shown.length === 0 && <p className="muted">Nothing in the library matches “{filter}”.</p>}
      {view === 'list' ? (
        <BookTable
          rows={shown.flatMap(([name, list]) => list.map((e) => ({ e, shelf: name })))}
          editionId={editionId}
          onOpen={onOpen}
        />
      ) : (
        shown.map(([name, list]) => {
          const tone = TONE.get(name) ?? 'other';
          // While filtering, matches show on their own rather than in stacks.
          const items: Item[] = needle ? list.map((e) => ({ book: e })) : stack(list);
          const opened = items.find(
            (i): i is Extract<Item, { series: string }> =>
              'series' in i && open === `${name}/${i.series}`,
          );
          return (
            <section key={name} className="shelf-row" aria-label={name}>
              <h3>{name}</h3>
              <ul className="covers">
                {items.map((item) => {
                  if ('book' in item) return book(item.book, tone);
                  const key = `${name}/${item.series}`;
                  const first = item.volumes[0] as Edition;
                  const isOpen = open === key;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        className="cover-button stack"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(isOpen ? null : key)}
                      >
                        {cover(
                          { ...first, title: item.series, work_title: item.series },
                          tone,
                          `${item.volumes.length} volumes`,
                        )}
                        <span className="cover-caption">
                          <span className="cover-name">{item.series}</span>
                          <span className="muted">
                            {isOpen ? 'Close' : `${item.volumes.length} volumes`}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {opened && (
                <section className="stack-open" aria-label={opened.series}>
                  <h4>
                    {opened.series}
                    <button type="button" className="quiet" onClick={() => setOpen(null)}>
                      Close
                    </button>
                  </h4>
                  <ul className="covers">{opened.volumes.map((e) => book(e, tone))}</ul>
                </section>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}

/** The library as a table, sorted by any column. */
function BookTable({
  rows,
  editionId,
  onOpen,
}: {
  rows: { e: Edition; shelf: string }[];
  editionId: string | undefined;
  onOpen: (id: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'shelf', desc: false });
  const shelfRank = new Map(SHELVES.map(([name], i) => [name, i]));
  const value = (r: { e: Edition; shelf: string }): string | number => {
    switch (sort.key) {
      case 'title':
        return r.e.title.toLowerCase();
      case 'author':
        return (r.e.author ?? '').toLowerCase();
      case 'shelf':
        return shelfRank.get(r.shelf) ?? 99;
      case 'language':
        return r.e.language;
      case 'date':
        return firstYear(r.e.date_display);
    }
  };
  const sorted = [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const c = x < y ? -1 : x > y ? 1 : a.e.title.localeCompare(b.e.title);
    return sort.desc ? -c : c;
  });
  const head = (key: SortKey, label: string) => (
    <th
      className="book-th"
      scope="col"
      aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}
    >
      <button
        type="button"
        className="quiet book-sort"
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : false }))}
      >
        {label}
        {sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  );
  return (
    <table className="book-table">
      <thead>
        <tr>
          {head('title', 'Title')}
          {head('author', 'Author')}
          {head('shelf', 'Shelf')}
          {head('date', 'Written')}
          {head('language', 'Language')}
        </tr>
      </thead>
      <tbody>
        {sorted.map(({ e, shelf }) => (
          <tr
            key={e.id}
            className="book-row"
            aria-current={e.id === editionId ? 'true' : undefined}
          >
            <td className="book-td">
              <button type="button" className="link-button" onClick={() => onOpen(e.id)}>
                {e.title}
              </button>
            </td>
            <td className="book-td">{e.author ?? ''}</td>
            <td className="book-td">{shelf}</td>
            <td className="book-td">{e.date_display ?? ''}</td>
            <td className="book-td">{e.language.toUpperCase()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The first year in a date like "c. 406–420" or "1906 (revised 1915)", for sorting. */
function firstYear(date: string | null | undefined) {
  const m = date ? /\d{3,4}/.exec(date) : null;
  return m ? Number(m[0]) : 99999;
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
