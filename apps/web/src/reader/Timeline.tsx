import {
  concerns,
  floruit,
  isAbout,
  TIMELINE_ERAS,
  TIMELINE_EVENTS,
  TIMELINE_PEOPLE,
  type TimelineEra,
  type TimelineEvent,
  type TimelinePerson,
  writtenWhen,
  wrote,
} from '@rlw/core';
import {
  BookOpen,
  Church,
  Flame,
  Globe,
  Landmark,
  type LucideIcon,
  ScrollText,
  Swords,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Edition } from '../api.ts';
import { PanelHeader } from '../PanelHeader.tsx';
import { openGuide } from './panels.ts';

/** The timeline runs from Pentecost to the end of the last century. */
const START = 30;
const END = 2000;

/**
 * How much of the strip each era takes. Years are to scale within an era, but
 * the eras are not to one another's scale: the medieval centuries, for which
 * the library has few books, would otherwise fill half of it.
 */
const WEIGHT: Record<string, number> = {
  apostolic: 1,
  'ante-nicene': 1.7,
  nicene: 1.9,
  medieval: 0.8,
  reformation: 0.9,
  puritan: 0.8,
  awakening: 0.8,
  missions: 1.1,
  holiness: 1.1,
  renewal: 0.6,
};
const TOTAL = TIMELINE_ERAS.reduce((n, e) => n + (WEIGHT[e.id] ?? 1), 0);

const KIND: Record<TimelineEvent['kind'], { icon: LucideIcon; label: string }> = {
  church: { icon: Church, label: 'The church' },
  council: { icon: Landmark, label: 'Council or creed' },
  persecution: { icon: Swords, label: 'Persecution' },
  scripture: { icon: ScrollText, label: 'Scripture' },
  revival: { icon: Flame, label: 'Revival' },
  mission: { icon: Globe, label: 'Missions' },
  world: { icon: Landmark, label: 'World events' },
};

type Entry =
  | { type: 'person'; year: number; person: TimelinePerson; books: Book[] }
  | { type: 'event'; year: number; event: TimelineEvent; books: Book[] };
type Book = { e: Edition; written: string | null; about: boolean };

const eraId = (era: TimelineEra) => `era-${era.id}`;
const entryId = (id: string) => `tl-${id}`;

/** "Acts.15" → "Acts 15". */
const refLabel = (ref: string) => ref.replace(/\./g, ' ').replace(/ (\d+) (\d+)/, ' $1:$2');

/**
 * The library on the line of the church's history: its eras, the people who
 * wrote its books, and the events around them. Each person shows the books of
 * theirs the library holds, placed where they lived; an event shows the books
 * that tell of it. A strip across the top shows the eras, and
 * jumps to an era. Opened from a book, it goes to that book's author.
 */
export function Timeline({
  editions,
  focus,
  onOpen,
  onClose,
}: {
  editions: Edition[];
  /** A person or event to bring into view ('augustine', 'nicaea'). */
  focus: string | null;
  onOpen: (editionId: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState('');
  const [showPeople, setShowPeople] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [onlyBooks, setOnlyBooks] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  // Every entry, with the library's books for it, in the order of the line.
  const entries = useMemo<Entry[]>(() => {
    const byTitle = (a: Book, b: Book) =>
      (yearOf(a) ?? 9999) - (yearOf(b) ?? 9999) || a.e.title.localeCompare(b.e.title);
    const people: Entry[] = TIMELINE_PEOPLE.map((person) => ({
      type: 'person',
      year: floruit(person),
      person,
      books: editions
        .filter((e) => wrote(person, e) || isAbout(person, e))
        .map((e) => ({
          e,
          written: writtenWhen(person, e) ?? (ancient(person) ? null : (e.date_display ?? null)),
          about: !wrote(person, e),
        }))
        .sort(byTitle),
    }));
    const events: Entry[] = TIMELINE_EVENTS.map((event) => ({
      type: 'event',
      year: event.year,
      event,
      books: editions
        .filter((e) => concerns(event, e))
        .map((e) => ({ e, written: null, about: false })),
    }));
    return [...people, ...events].sort(
      (a, b) => a.year - b.year || (a.type === 'event' ? -1 : 1) - (b.type === 'event' ? -1 : 1),
    );
  }, [editions]);

  const needle = filter.trim().toLowerCase();
  const shown = entries.filter((x) => {
    if (x.type === 'person' ? !showPeople : !showEvents) return false;
    if (onlyBooks && x.books.length === 0) return false;
    if (!needle) return true;
    const words =
      x.type === 'person'
        ? [x.person.name, x.person.role, x.person.dates]
        : [x.event.title, x.event.summary, x.event.dates];
    return [...words, ...x.books.map((b) => b.e.title)].some((t) =>
      t.toLowerCase().includes(needle),
    );
  });
  const eras = TIMELINE_ERAS.map((era) => ({
    era,
    items: shown.filter((x) => x.year >= era.from && (x.year < era.to || era.to === END)),
  }));

  const jump = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const goTo = (id: string) => {
    // An entry hidden by the filters is shown again before going to it.
    setFilter('');
    setOnlyBooks(false);
    setShowPeople(true);
    setShowEvents(true);
    setFlash(id);
    requestAnimationFrame(() =>
      document.getElementById(entryId(id))?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    );
  };

  // Opened for a book or a person: go to them.
  useEffect(() => {
    if (!focus) return;
    setFlash(focus);
    const t = setTimeout(
      () => document.getElementById(entryId(focus))?.scrollIntoView({ block: 'center' }),
      50,
    );
    return () => clearTimeout(t);
  }, [focus]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2400);
    return () => clearTimeout(t);
  }, [flash]);

  const count = (era: TimelineEra) =>
    entries.filter(
      (x) => x.year >= era.from && x.year < era.to && x.type === 'person' && x.books.length > 0,
    ).length;

  return (
    <div className="reader-text timeline">
      <PanelHeader title="Timeline" onClose={onClose}>
        <input
          type="search"
          className="library-filter"
          placeholder="Find a person, event or book"
          aria-label="Filter the timeline"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </PanelHeader>

      <div className="tl-top">
        <nav className="tl-ribbon" aria-label="Eras">
          {TIMELINE_ERAS.map((era) => (
            <button
              key={era.id}
              type="button"
              className="tl-band"
              data-era={era.id}
              style={{ flexGrow: WEIGHT[era.id] ?? 1 }}
              title={`${era.name}, ${era.from}–${era.to}`}
              aria-label={`${era.name}, ${era.from}–${era.to}`}
              onClick={() => jump(eraId(era))}
            >
              <span className="tl-band-name">{era.name.replace(/^The /, '')}</span>
            </button>
          ))}
          {TIMELINE_PEOPLE.map((p) => (
            <button
              key={p.id}
              type="button"
              className="tl-tick"
              style={{ left: `${pct(floruit(p))}%` }}
              title={`${p.name} (${p.dates})`}
              aria-label={`${p.name} (${p.dates})`}
              tabIndex={-1}
              onClick={() => goTo(p.id)}
            />
          ))}
        </nav>
        <div className="tl-scale" aria-hidden="true">
          {[100, 325, 750, 1500, 1800].map((y) => (
            <span key={y} className="tl-year" style={{ left: `${pct(y)}%` }}>
              {y}
            </span>
          ))}
        </div>
        <fieldset className="tl-show">
          <legend className="visually-hidden">Show on the timeline</legend>
          <label>
            <input
              type="checkbox"
              checked={showPeople}
              onChange={(e) => setShowPeople(e.target.checked)}
            />
            <Users size={14} aria-hidden="true" /> People
          </label>
          <label>
            <input
              type="checkbox"
              checked={showEvents}
              onChange={(e) => setShowEvents(e.target.checked)}
            />
            <Landmark size={14} aria-hidden="true" /> Events
          </label>
          <label>
            <input
              type="checkbox"
              checked={onlyBooks}
              onChange={(e) => setOnlyBooks(e.target.checked)}
            />
            <BookOpen size={14} aria-hidden="true" /> Only with books in the library
          </label>
        </fieldset>
      </div>

      {shown.length === 0 && <p className="muted">Nothing on the timeline matches “{filter}”.</p>}

      {eras.map(({ era, items }) =>
        items.length === 0 ? null : (
          <section key={era.id} id={eraId(era)} className="tl-era" data-era={era.id}>
            <header className="tl-era-head">
              <h3>{era.name}</h3>
              <span className="tl-era-dates">
                {era.from}–{era.to}
                {count(era) > 0 &&
                  ` · ${count(era)} ${count(era) === 1 ? 'author' : 'authors'} in the library`}
              </span>
              <p>{era.summary}</p>
            </header>
            <ol className="tl-line">
              {items.map((x) =>
                x.type === 'person' ? (
                  <PersonEntry
                    key={x.person.id}
                    x={x}
                    flash={flash === x.person.id}
                    contemporaries={contemporaries(x.person)}
                    onPerson={goTo}
                    onOpen={onOpen}
                  />
                ) : (
                  <EventEntry key={x.event.id} x={x} flash={flash === x.event.id} onOpen={onOpen} />
                ),
              )}
            </ol>
          </section>
        ),
      )}
      <p className="tl-foot muted">
        Dates marked “c.” are approximate, as the sources give them. A person is placed at the
        middle of their working life.
      </p>
    </div>
  );
}

function PersonEntry({
  x,
  flash,
  contemporaries,
  onPerson,
  onOpen,
}: {
  x: Extract<Entry, { type: 'person' }>;
  flash: boolean;
  contemporaries: TimelinePerson[];
  onPerson: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const { person: p, books } = x;
  return (
    <li
      id={entryId(p.id)}
      className="tl-entry tl-person"
      data-flash={flash || undefined}
      data-books={books.length > 0 || undefined}
    >
      <span className="tl-when">{p.dates}</span>
      <span className="tl-dot" aria-hidden="true" />
      <div className="tl-body">
        <h4 className="tl-name">{p.name}</h4>
        <p className="tl-role">{p.role}</p>
        <span className="tl-life" aria-hidden="true">
          <span
            className="tl-life-span"
            style={{
              left: `${pct(p.born)}%`,
              width: `${Math.max(0.6, pct(p.died) - pct(p.born))}%`,
            }}
          />
        </span>
        {books.length > 0 && (
          <BookList books={books} names={[p.name, ...(p.authors ?? [])]} onOpen={onOpen} />
        )}
        {contemporaries.length > 0 && (
          <p className="tl-contemporaries">
            <span className="muted">Lived alongside </span>
            {contemporaries.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ', '}
                <button type="button" className="link-button" onClick={() => onPerson(c.id)}>
                  {c.name}
                </button>
              </span>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}

function EventEntry({
  x,
  flash,
  onOpen,
}: {
  x: Extract<Entry, { type: 'event' }>;
  flash: boolean;
  onOpen: (id: string) => void;
}) {
  const { event: ev, books } = x;
  const { icon: Icon, label } = KIND[ev.kind];
  return (
    <li
      id={entryId(ev.id)}
      className="tl-entry tl-event"
      data-kind={ev.kind}
      data-flash={flash || undefined}
    >
      <span className="tl-when">{ev.dates}</span>
      <span className="tl-mark" title={label}>
        <Icon size={13} aria-hidden="true" />
        <span className="visually-hidden">{label}</span>
      </span>
      <div className="tl-body">
        <h4 className="tl-title">{ev.title}</h4>
        <p className="tl-summary">{ev.summary}</p>
        {(ev.ref || books.length > 0) && (
          <div className="tl-links">
            {ev.ref && (
              <button
                type="button"
                className="tl-book tl-ref"
                onClick={() => openGuide(ev.ref as string)}
              >
                <ScrollText size={14} aria-hidden="true" />
                {refLabel(ev.ref)}
              </button>
            )}
          </div>
        )}
        {books.length > 0 && <BookList books={books} onOpen={onOpen} />}
      </div>
    </li>
  );
}

/** A person's or event's books; a long list shows its first few until opened. */
function BookList({
  books,
  names = [],
  onOpen,
}: {
  books: Book[];
  /** The person's names, taken off the front of their books' titles. */
  names?: string[];
  onOpen: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const FEW = 4;
  const list = all ? books : books.slice(0, FEW);
  return (
    <ul className="tl-books">
      {list.map(({ e, written, about }) => (
        <li key={e.id}>
          <button type="button" className="tl-book" onClick={() => onOpen(e.id)}>
            <BookOpen size={14} aria-hidden="true" />
            <span className="tl-book-title">{bookTitle(e, names)}</span>
            {(written || about) && (
              <span className="tl-book-note">{about ? 'about' : written}</span>
            )}
          </button>
        </li>
      ))}
      {books.length > FEW && (
        <li>
          <button type="button" className="link-button tl-more" onClick={() => setAll(!all)}>
            {all ? 'Fewer' : `All ${books.length} books`}
          </button>
        </li>
      )}
    </ul>
  );
}

/** Where a year falls along the whole line, as a percentage. */
function pct(year: number) {
  const y = Math.min(Math.max(year, START), END);
  let before = 0;
  for (const era of TIMELINE_ERAS) {
    const w = WEIGHT[era.id] ?? 1;
    if (y < era.to || era.to === END) {
      return ((before + (w * (y - era.from)) / (era.to - era.from)) / TOTAL) * 100;
    }
    before += w;
  }
  return 100;
}

/** Before printing, a book's catalogue date is its translator's, not its author's. */
const ancient = (p: TimelinePerson) => p.died < 1450;

function yearOf(b: Book) {
  const m = b.written ? /\d{1,4}/.exec(b.written) : null;
  return m ? Number(m[0]) : null;
}

/**
 * "Augustine of Hippo: The Confessions" → "The Confessions", under Augustine:
 * the author is already named. Others' books keep their full title.
 */
function bookTitle(e: Edition, names: string[]) {
  const m = /^([^:]{2,60}): (.+)$/.exec(e.title);
  return m && names.includes(m[1] as string) ? (m[2] as string) : e.title;
}

/** Up to four people whose working lives overlapped most with this one's. */
function contemporaries(p: TimelinePerson): TimelinePerson[] {
  const overlap = (q: TimelinePerson) =>
    Math.min(p.died, q.died) - Math.max(p.born + 15, q.born + 15);
  return TIMELINE_PEOPLE.filter((q) => q.id !== p.id && overlap(q) >= 10)
    .sort((a, b) => Math.abs(floruit(a) - floruit(p)) - Math.abs(floruit(b) - floruit(p)))
    .slice(0, 4);
}
