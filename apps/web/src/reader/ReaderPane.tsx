import { formatReference, parseReference } from '@rlw/core';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  type Edition,
  fetchEditions,
  fetchPassages,
  fetchSections,
  locate,
  NetworkError,
  type Passage,
  type SearchHit,
  type Section,
  searchLibrary,
} from '../api.ts';
import { Elsewhere } from './Elsewhere.tsx';
import { PassageText } from './PassageText.tsx';
import { SelectionBar } from './SelectionBar.tsx';

const PLACE = 'rlw.reader.place';

interface Place {
  edition?: string;
  section?: Record<string, string>;
}

function loadPlace(): Place {
  try {
    return JSON.parse(localStorage.getItem(PLACE) ?? '{}') as Place;
  } catch {
    return {};
  }
}

/** "John 3", "Tractate I › Chapter 2": the section's own label behind its ancestors'. */
function sectionNames(sections: Section[]): Map<string, string> {
  const byId = new Map(sections.map((s) => [s.id, s]));
  // CCEL often puts a bare numbering code ("i", "iv", "3") in the label; a title says more.
  const code = (l: string | null) => !!l && /^[ivxlcdm]+\.?$|^\d+\.?$/i.test(l.trim());
  const label = (s: Section) => (s.kind !== 'chapter' && code(s.label) && s.title ? null : s.label);
  const name = (s: Section) => label(s) ?? s.title ?? s.kind;
  const own = (s: Section) =>
    label(s) &&
    s.title &&
    s.kind !== 'chapter' &&
    (label(s) as string).replace(/\.$/, '') !== s.title.replace(/\.$/, '')
      ? `${label(s)}: ${s.title}`
      : name(s);
  const names = new Map<string, string>();
  for (const s of sections) {
    const parts = [own(s)];
    for (
      let p = s.parent_id && byId.get(s.parent_id);
      p;
      p = p.parent_id && byId.get(p.parent_id)
    ) {
      parts.unshift(name(p));
    }
    const bibleChapter = s.kind === 'chapter' && parts.length === 2;
    names.set(s.id, bibleChapter ? parts.join(' ') : parts.join(' › '));
  }
  return names;
}

const errorText = (err: unknown) =>
  err instanceof NetworkError
    ? 'Offline: the library needs a connection until per-book downloads arrive.'
    : 'This text could not be loaded.';

export function ReaderPane() {
  const [editions, setEditions] = useState<Edition[]>();
  const [sections, setSections] = useState<Section[]>();
  const [content, setContent] = useState<{
    passages: Passage[];
    pages: Record<string, string | null>;
  }>();
  const [place, setPlace] = useState<Place>(loadPlace);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchState | null>(null);
  const [textRoot, setTextRoot] = useState<HTMLDivElement | null>(null);
  const [elsewhere, setElsewhere] = useState(false);

  useEffect(() => {
    fetchEditions().then(setEditions, (e) => setError(errorText(e)));
  }, []);

  const edition = editions?.find((e) => e.id === place.edition) ?? editions?.[0];
  const editionId = edition?.id;

  useEffect(() => {
    if (!editionId) return;
    setSections(undefined);
    fetchSections(editionId).then(setSections, (e) => setError(errorText(e)));
  }, [editionId]);

  const readable = useMemo(() => sections?.filter((s) => s.has_text) ?? [], [sections]);
  const names = useMemo(() => sectionNames(sections ?? []), [sections]);
  const sectionId =
    editionId && readable.find((s) => s.id === place.section?.[editionId])
      ? place.section?.[editionId]
      : readable[0]?.id;
  const at = readable.findIndex((s) => s.id === sectionId);
  const current = readable[at];

  // Bibles: pick a book, then a chapter. Other works: one list of sections.
  const books = useMemo(() => (sections ?? []).filter((s) => s.kind === 'book'), [sections]);
  const bookOf = (s: Section | undefined) => (s?.kind === 'chapter' ? s.parent_id : null);
  const currentBook = bookOf(current);
  const chapters = useMemo(
    () => readable.filter((s) => currentBook && s.parent_id === currentBook),
    [readable, currentBook],
  );

  useEffect(() => {
    if (!editionId || !sectionId) return;
    setContent(undefined);
    setError(null);
    fetchPassages(editionId, sectionId).then(setContent, (e) => setError(errorText(e)));
  }, [editionId, sectionId]);

  // After a jump or a search hit, bring the passage into view and mark it.
  useEffect(() => {
    if (!content || !target) return;
    const el = document.querySelector(`.reader-text [data-key="${CSS.escape(target)}"]`);
    el?.scrollIntoView({ block: 'center' });
  }, [content, target]);

  const go = (next: Place, passageKey: string | null = null) => {
    setElsewhere(false);
    const merged = { ...place, ...next, section: { ...place.section, ...next.section } };
    setPlace(merged);
    setTarget(passageKey);
    localStorage.setItem(PLACE, JSON.stringify(merged));
    if (!passageKey) document.querySelector('.reader-text')?.scrollTo({ top: 0 });
  };
  const goSection = (id: string | undefined) => {
    setNotice(null);
    if (editionId && id) go({ section: { [editionId]: id } });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = query.trim();
    if (!text || !editionId) return;
    setNotice(null);
    if (parseReference(text)) {
      try {
        const found = await locate(editionId, text);
        setResults(null);
        go({ section: { [editionId]: found.section_id } }, found.passage_key);
        if (found.mapped_to) {
          setNotice(`${found.label} is numbered ${found.mapped_to} in this edition.`);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotice(
            `${edition?.abbreviation ?? 'This edition'} does not contain ${parseReference(text) ? formatReference(parseReference(text) as never) : text}.`,
          );
        } else setNotice(errorText(err));
      }
      return;
    }
    runSearch(text, results?.scope ?? 'edition');
  };

  const runSearch = (text: string, scope: 'edition' | 'library') => {
    setResults({ query: text, scope, hits: null, counts: {} });
    searchLibrary(text, scope === 'edition' ? editionId : undefined).then(
      (r) => setResults({ query: text, scope, hits: r.hits, counts: r.counts }),
      (err) => {
        setResults(null);
        setNotice(errorText(err));
      },
    );
  };

  const openHit = (hit: SearchHit) => {
    setNotice(null);
    go({ edition: hit.edition_id, section: { [hit.edition_id]: hit.section_id } }, hit.passage_key);
  };

  const groups = useMemo(() => {
    const g: [string, Edition[]][] = [
      ['Scripture', []],
      ['Church Fathers', []],
      ['Commentaries', []],
      ['Theology and devotion', []],
      ['Other', []],
    ];
    const order = ['scripture', 'patristic', 'commentary', 'theology'];
    for (const e of editions ?? []) {
      const i = order.indexOf(e.work_kind);
      g[i < 0 ? 4 : i]?.[1].push(e);
    }
    return g.filter(([, list]) => list.length > 0);
  }, [editions]);

  return (
    <section className="pane reader" aria-label="Source reader">
      <div className="reader-bar">
        <select
          aria-label="Edition"
          className="reader-edition"
          value={editionId ?? ''}
          onChange={(e) => {
            setNotice(null);
            go({ edition: e.target.value });
          }}
        >
          {groups.map(([label, list]) => (
            <optgroup key={label} label={label}>
              {list.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.abbreviation ? `${e.abbreviation} — ` : ''}
                  {e.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <search className="reader-find">
          <form onSubmit={submit}>
            <input
              type="search"
              aria-label="Go to a reference or search"
              placeholder="Jn 3:5, or search…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="go"
            />
          </form>
        </search>
      </div>
      <div className="reader-bar reader-nav">
        <button
          type="button"
          className="quiet"
          aria-label="Previous section"
          disabled={at <= 0}
          onClick={() => goSection(readable[at - 1]?.id)}
        >
          ‹
        </button>
        {books.length > 0 && currentBook ? (
          <>
            <select
              aria-label="Book"
              value={currentBook}
              onChange={(e) => goSection(readable.find((s) => s.parent_id === e.target.value)?.id)}
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title ?? b.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Chapter"
              className="reader-chapter"
              value={sectionId ?? ''}
              onChange={(e) => goSection(e.target.value)}
            >
              {chapters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </>
        ) : (
          <select
            aria-label="Section"
            value={sectionId ?? ''}
            onChange={(e) => goSection(e.target.value)}
          >
            {readable.map((s) => (
              <option key={s.id} value={s.id}>
                {names.get(s.id)}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="quiet"
          aria-label="Next section"
          disabled={at < 0 || at >= readable.length - 1}
          onClick={() => goSection(readable[at + 1]?.id)}
        >
          ›
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={elsewhere}
          onClick={() => setElsewhere(!elsewhere)}
          title="Authors and works the library links to but does not hold"
        >
          Elsewhere
        </button>
      </div>

      {notice && (
        <p className="reader-notice" role="status">
          {notice}
        </p>
      )}

      {elsewhere ? (
        <Elsewhere onClose={() => setElsewhere(false)} />
      ) : results ? (
        <SearchResults
          state={results}
          editions={editions ?? []}
          editionId={editionId}
          onScope={(scope) => runSearch(results.query, scope)}
          onOpen={(hit) => {
            openHit(hit);
            setResults(null);
          }}
          onClose={() => setResults(null)}
        />
      ) : (
        <div className="reader-text" lang={edition?.language} ref={setTextRoot}>
          {error && <p className="muted">{error}</p>}
          {editions?.length === 0 && (
            <p className="muted">
              The library is empty. Import texts with the importer (see docs/operations.md).
            </p>
          )}
          {content && edition && <Passages {...content} target={target} />}
          {content && edition && (
            <SelectionBar
              root={textRoot}
              passages={content.passages}
              pages={content.pages}
              edition={edition}
              sectionName={current?.label ?? current?.title ?? ''}
            />
          )}
          {edition && <Credit edition={edition} />}
        </div>
      )}
    </section>
  );
}

interface SearchState {
  query: string;
  scope: 'edition' | 'library';
  hits: SearchHit[] | null;
  counts: Record<string, number>;
}

/** «…» marks the matched words in a snippet (ts_headline). */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/«|»/);
  return (
    <>
      {parts.map((p, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed split of one string
        i % 2 === 1 ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

function SearchResults({
  state,
  editions,
  editionId,
  onScope,
  onOpen,
  onClose,
}: {
  state: SearchState;
  editions: Edition[];
  editionId: string | undefined;
  onScope: (scope: 'edition' | 'library') => void;
  onOpen: (hit: SearchHit) => void;
  onClose: () => void;
}) {
  const current = editions.find((e) => e.id === editionId);
  const total = Object.values(state.counts).reduce((a, b) => a + b, 0);
  const where = (h: SearchHit) => {
    if (h.section_ref && /^[1-4]?[A-Z][A-Za-z]*\.\d+$/.test(h.section_ref)) {
      const verse = h.passage_key.split('.').at(-1);
      return `${h.parent_label ?? ''} ${h.section_label ?? ''}${h.kind === 'verse' ? `:${verse}` : ''}`.trim();
    }
    return [h.parent_label, h.section_label].filter(Boolean).join(' › ');
  };
  return (
    <div className="reader-text search-results">
      <div className="search-head">
        <fieldset className="segmented" aria-label="Search in">
          <button
            type="button"
            aria-pressed={state.scope === 'edition'}
            onClick={() => onScope('edition')}
          >
            {current?.abbreviation ?? 'This edition'}
          </button>
          <button
            type="button"
            aria-pressed={state.scope === 'library'}
            onClick={() => onScope('library')}
          >
            Whole library
          </button>
        </fieldset>
        <button type="button" className="quiet" onClick={onClose}>
          Back to reading
        </button>
      </div>
      {state.hits === null ? (
        <p className="muted">Searching…</p>
      ) : state.hits.length === 0 ? (
        <p className="muted">Nothing found for “{state.query}”.</p>
      ) : (
        <>
          <p className="muted search-count">
            {total} passage{total === 1 ? '' : 's'}
            {total > state.hits.length ? `; the ${state.hits.length} best matches` : ''}
            {state.scope === 'library' && Object.keys(state.counts).length > 1 && (
              <>
                {' '}
                (
                {Object.entries(state.counts)
                  .map(
                    ([id, n]) => `${editions.find((e) => e.id === id)?.abbreviation ?? '?'} ${n}`,
                  )
                  .join(', ')}
                )
              </>
            )}
          </p>
          <ol className="hits">
            {state.hits.map((h) => (
              <li key={h.id}>
                <button type="button" className="hit" onClick={() => onOpen(h)}>
                  <span className="hit-where">
                    {state.scope === 'library' && <strong>{h.abbreviation} </strong>}
                    {where(h)}
                  </span>
                  <span className="hit-text">
                    <Snippet text={h.snippet} />
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

/** Verses run on within a paragraph; a break at a verse's start begins a new one. */
function Passages({
  passages,
  pages,
  target,
}: {
  passages: Passage[];
  pages: Record<string, string | null>;
  target: string | null;
}) {
  const pageLabel = (i: number) => pages[i] ?? '?';
  // Mark a printed page where a paragraph starts on a new one.
  const startsPage = new Set<string>();
  let prevEnd: number | null = null;
  for (const p of passages) {
    if (p.page_start !== null && p.page_start !== prevEnd) startsPage.add(p.id);
    prevEnd = p.page_end ?? prevEnd;
  }
  const blocks: { key: string; heading?: Passage; verses: Passage[]; poetry: boolean }[] = [];
  for (const p of passages) {
    if (p.kind === 'heading') {
      blocks.push({ key: p.id, heading: p, verses: [], poetry: false });
      continue;
    }
    const breaks = p.markup.filter((m) => m.type === 'break' && m.start === 0);
    const last = blocks.at(-1);
    if (p.kind !== 'verse' || !last || last.heading || breaks.length > 0) {
      const poetry = breaks.some((b) => /^q/.test(b.attrs?.style ?? ''));
      blocks.push({ key: p.id, verses: [p], poetry });
    } else {
      last.verses.push(p);
    }
  }
  return (
    <>
      {blocks.map((b) => {
        if (b.heading) {
          return (
            <h3
              key={b.key}
              data-passage-id={b.heading.id}
              className={`reader-heading h-${b.heading.markup.find((m) => m.type === 'heading')?.attrs?.style ?? 'h'}`}
            >
              <PassageText text={b.heading.text} markup={b.heading.markup} pageLabel={pageLabel} />
            </h3>
          );
        }
        return (
          <p key={b.key} className={b.poetry ? 'reader-p poetry' : 'reader-p'}>
            {b.verses.map((v) => (
              <span
                key={v.id}
                className={v.passage_key === target ? 'passage target' : 'passage'}
                data-key={v.passage_key}
                data-passage-id={v.id}
              >
                {v.kind === 'verse' && (
                  <sup className="verse-num" data-nontext>
                    {v.passage_key.split('.').at(-1)}
                  </sup>
                )}
                {startsPage.has(v.id) && v.page_start !== null && (
                  <span className="page-mark" data-nontext>
                    {pageLabel(v.page_start)}
                  </span>
                )}
                <PassageText
                  text={v.text}
                  markup={v.markup}
                  pageBreaks={v.page_breaks}
                  pageLabel={pageLabel}
                />
                <span data-nontext> </span>
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
}

function Credit({ edition: e }: { edition: Edition }) {
  return (
    <footer className="reader-credit">
      <p>
        <strong>{e.title}.</strong> {e.attribution_text}
      </p>
      <p>
        {e.license_status === 'public_domain' && 'Public domain. '}
        {e.license_name &&
          (e.license_url ? (
            <a href={e.license_url} target="_blank" rel="noreferrer">
              {e.license_name}
            </a>
          ) : (
            e.license_name
          ))}
        {e.license_name && '. '}
        {e.rights_note}
        {e.private && ' Private to your library.'}
        {e.source_url && (
          <>
            {' '}
            Source:{' '}
            <a href={e.source_url} target="_blank" rel="noreferrer">
              {new URL(e.source_url).host}
            </a>
            .
          </>
        )}
      </p>
    </footer>
  );
}
