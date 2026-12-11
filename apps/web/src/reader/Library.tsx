import { Check, ChevronDown, ChevronRight, LayoutGrid, List, Pin, PinOff, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Edition } from '../api.ts';
import { PanelHeader } from '../PanelHeader.tsx';
import { forgetReading, type Recent, togglePin, usePins, useRecent } from './recent.ts';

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
  ['Reformation and Puritans', 'reformation'],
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
export type Item = { book: Edition } | { series: string; volumes: Edition[] };

const volumeNumber = (e: Edition) => Number.parseInt(e.volume ?? '', 10) || 0;

/** Books sharing a series (two or more on the shelf) become one stack, where the first stood. */
export function stack(list: Edition[]): Item[] {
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

/** The id of a shelf's place on the page, for the links at the top. */
const shelfId = (name: string) => `shelf-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`;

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
  const [sort, setSort] = useState<Sort>({ key: 'shelf', desc: false });
  /** Scroll to a shelf; the list is put in shelf order first so the shelf is together. */
  const jump = (name: string) => {
    if (view === 'list' && sort.key !== 'shelf') setSort({ key: 'shelf', desc: false });
    requestAnimationFrame(() =>
      document
        .getElementById(shelfId(name))
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  };
  const count = groups.reduce((n, [, list]) => n + list.length, 0);
  const byId = new Map(
    groups.flatMap(([name, list]) => list.map((e) => [e.id, { e, name }] as const)),
  );
  const recent = useRecent().filter((r) => byId.has(r.id));
  const pins = usePins().filter((id) => byId.has(id));
  const pinned = new Set(pins);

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

  const pinButton = (e: Edition) => (
    <button
      type="button"
      className="cover-pin"
      aria-pressed={pinned.has(e.id)}
      aria-label={pinned.has(e.id) ? `Unpin ${e.title}` : `Pin ${e.title}`}
      title={pinned.has(e.id) ? 'Unpin' : 'Pin to the top of the library'}
      onClick={() => togglePin(e.id)}
    >
      {pinned.has(e.id) ? <PinOff size={14} /> : <Pin size={14} />}
    </button>
  );

  /** A book in Continue reading: where the reader was, and how far through. */
  const reading = (r: Recent) => {
    const hit = byId.get(r.id);
    if (!hit) return null;
    const { e, name } = hit;
    const pct = Math.round(r.progress * 100);
    return (
      <li key={e.id} className="cover-item">
        <button
          type="button"
          className="cover-button"
          aria-current={e.id === editionId ? 'true' : undefined}
          onClick={() => onOpen(e.id)}
        >
          {cover(e, TONE.get(name) ?? 'other')}
          <span className="cover-progress" aria-hidden="true">
            <span className="cover-progress-bar" style={{ width: `${Math.max(3, pct)}%` }} />
          </span>
          <span className="cover-caption">
            <span className="cover-name">{e.title}</span>
            <span className="muted">
              {[r.label, pct > 0 ? `${pct}% through` : 'Just started'].filter(Boolean).join(' · ')}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="cover-pin"
          aria-label={`Remove ${e.title} from Continue reading`}
          title="Remove from Continue reading"
          onClick={() => forgetReading(e.id)}
        >
          <X size={14} />
        </button>
      </li>
    );
  };

  const book = (e: Edition, tone: string) => (
    <li key={e.id} className="cover-item">
      {pinButton(e)}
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
      {!needle && recent.length > 0 && (
        <section className="shelf-row" aria-label="Continue reading">
          <h3>Continue reading</h3>
          <ul className="covers">{recent.map(reading)}</ul>
        </section>
      )}
      {!needle && pins.length > 0 && (
        <section className="shelf-row" aria-label="Pinned">
          <h3>Pinned</h3>
          <ul className="covers">
            {pins.map((id) => {
              const hit = byId.get(id);
              return hit ? book(hit.e, TONE.get(hit.name) ?? 'other') : null;
            })}
          </ul>
        </section>
      )}
      {shown.length > 1 && (
        <nav className="shelf-jump" aria-label="Shelves">
          {shown.map(([name]) => (
            <a
              key={name}
              href={`#${shelfId(name)}`}
              className="shelf-link"
              onClick={(ev) => {
                ev.preventDefault();
                jump(name);
              }}
            >
              {name}
            </a>
          ))}
        </nav>
      )}
      {shown.length === 0 && <p className="muted">Nothing in the library matches “{filter}”.</p>}
      {view === 'list' ? (
        <BookTable
          shelves={shown}
          grouped={!needle}
          sort={sort}
          setSort={setSort}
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
            <section key={name} id={shelfId(name)} className="shelf-row" aria-label={name}>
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

type Sort = { key: SortKey; desc: boolean };
type Row = { e: Edition; shelf: string };
type TableItem = { row: Row } | { shelf: string; series: string; volumes: Edition[] };

/**
 * The library as a table, sorted by any column. A multi-volume work is one
 * row that opens to list its volumes. Sorted by shelf, each shelf starts with
 * a heading row the links at the top jump to.
 */
function BookTable({
  shelves,
  grouped,
  sort,
  setSort,
  editionId,
  onOpen,
}: {
  shelves: [string, Edition[]][];
  grouped: boolean;
  sort: Sort;
  setSort: (f: (s: Sort) => Sort) => void;
  editionId: string | undefined;
  onOpen: (id: string) => void;
}) {
  const [openSeries, setOpenSeries] = useState<Set<string>>(() => new Set());
  const shelfRank = new Map(SHELVES.map(([name], i) => [name, i]));
  const items: TableItem[] = shelves.flatMap(([shelf, list]) =>
    (grouped ? stack(list) : list.map((e) => ({ book: e }))).map(
      (i): TableItem =>
        'book' in i
          ? { row: { e: i.book, shelf } }
          : { shelf, series: i.series, volumes: i.volumes },
    ),
  );
  const lead = (i: TableItem): Row =>
    'row' in i ? i.row : { e: { ...(i.volumes[0] as Edition), title: i.series }, shelf: i.shelf };
  const value = (r: Row): string | number => {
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
  const sorted = [...items].sort((a, b) => {
    const ra = lead(a);
    const rb = lead(b);
    const x = value(ra);
    const y = value(rb);
    const c = x < y ? -1 : x > y ? 1 : ra.e.title.localeCompare(rb.e.title);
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
  const bookRow = ({ e, shelf }: Row, volume = false) => (
    <tr
      key={e.id}
      className={volume ? 'book-row book-volume' : 'book-row'}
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
  );
  const rows: ReactNode[] = [];
  let lastShelf: string | null = null;
  for (const item of sorted) {
    const r = lead(item);
    if (sort.key === 'shelf' && r.shelf !== lastShelf) {
      lastShelf = r.shelf;
      rows.push(
        <tr key={`shelf:${r.shelf}`} id={shelfId(r.shelf)} className="book-shelf">
          <th colSpan={5} scope="colgroup" className="book-shelf-th">
            {r.shelf}
          </th>
        </tr>,
      );
    }
    if ('row' in item) {
      rows.push(bookRow(item.row));
      continue;
    }
    const key = `${item.shelf}/${item.series}`;
    const isOpen = openSeries.has(key);
    const toggle = () =>
      setOpenSeries((s) => {
        const next = new Set(s);
        if (isOpen) next.delete(key);
        else next.add(key);
        return next;
      });
    rows.push(
      <tr key={key} className="book-row book-series">
        <td className="book-td">
          <button
            type="button"
            className="link-button series-toggle"
            aria-expanded={isOpen}
            onClick={toggle}
          >
            {isOpen ? (
              <ChevronDown size={14} className="series-chevron" />
            ) : (
              <ChevronRight size={14} className="series-chevron" />
            )}
            <span>
              {item.series} <span className="muted">· {item.volumes.length} volumes</span>
            </span>
          </button>
        </td>
        <td className="book-td">{r.e.author ?? ''}</td>
        <td className="book-td">{item.shelf}</td>
        <td className="book-td">{r.e.date_display ?? ''}</td>
        <td className="book-td">{r.e.language.toUpperCase()}</td>
      </tr>,
    );
    if (isOpen) for (const e of item.volumes) rows.push(bookRow({ e, shelf: item.shelf }, true));
  }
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
      <tbody>{rows}</tbody>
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
