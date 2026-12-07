import { anchorSegments, formatReference, parseReference } from '@rlw/core';
import {
  type FormEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ApiError,
  type Edition,
  fetchPackageVersions,
  NetworkError,
  type Passage,
  type SearchHit,
  type Section,
} from '../api.ts';
import type { Mark, ReadingPosition } from '../local/study.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { Ask } from './Ask.tsx';
import { CheckText } from './CheckText.tsx';
import { CitedHere } from './CitedHere.tsx';
import { Downloads, useDownloading } from './Downloads.tsx';
import { Elsewhere } from './Elsewhere.tsx';
import { MarkEditor } from './MarkEditor.tsx';
import { Marks } from './Marks.tsx';
import { onOpenInReader } from './navigate.ts';
import { PageView } from './PageView.tsx';
import { type PaintedHighlight, PassageText } from './PassageText.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { Shelf } from './Shelf.tsx';
import { LibrarySource } from './source.ts';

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
    ? 'Offline, and this edition is not downloaded. Downloaded editions open without a connection (Offline button).'
    : 'This text could not be loaded.';

export function ReaderPane() {
  const [editions, setEditions] = useState<Edition[]>();
  // Sections are kept with the edition they belong to, so a switch never pairs
  // the new edition with the old one's sections.
  const [loadedSections, setLoadedSections] = useState<{ editionId: string; list: Section[] }>();
  const [content, setContent] = useState<{
    passages: Passage[];
    pages: Record<string, string | null>;
  }>();
  const [place, setPlace] = useState<Place>(loadPlace);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  /** Counts jumps, so going to the same passage again scrolls and flashes again. */
  const [jump, setJump] = useState(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchState | null>(null);
  const [textRoot, setTextRoot] = useState<HTMLDivElement | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  /** Ask (4.2): open, and kept mounted once used so a conversation survives a look at its evidence. */
  const [askOpen, setAskOpen] = useState(false);
  const [askUsed, setAskUsed] = useState(false);
  /** Showing the original pages of a PDF instead of the text (3.1). */
  const [pagesOpen, setPagesOpen] = useState(false);
  /** Checking the text against the pages (3.3); the passage to start at, if any. */
  const [checking, setChecking] = useState<{ start: string | null } | null>(null);
  /** Bumped after a correction, to load the section's text again. */
  const [textReload, setTextReload] = useState(0);
  const [marksOpen, setMarksOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; top: number } | null>(null);
  const { store } = useSession();
  const source = useMemo(() => new LibrarySource(store.offline), [store]);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [offline, setOffline] = useState(false);
  const downloaded = useStoreQuery(() => store.offline.downloads(), []);
  const downloading = useDownloading();

  const [editionsVersion, setEditionsVersion] = useState(0);
  const reloadEditions = useCallback(() => setEditionsVersion((n) => n + 1), []);
  useEffect(() => {
    if (editionsVersion < 0) return;
    source.editions().then(
      (list) => {
        setEditions(list);
        setOffline(source.offline);
      },
      (e) => setError(errorText(e)),
    );
  }, [source, editionsVersion]);

  // Online: note which downloaded editions have changed on the server.
  const downloadedIds = (downloaded ?? []).map((d) => d.id).join(',');
  useEffect(() => {
    if (offline || !downloadedIds) return;
    fetchPackageVersions(downloadedIds.split(',')).then(
      async (versions) => {
        await store.offline.setLatest(versions);
        store.emit();
      },
      () => {},
    );
  }, [offline, downloadedIds, store]);

  const edition = editions?.find((e) => e.id === place.edition) ?? editions?.[0];
  const editionId = edition?.id;

  const sections =
    loadedSections && loadedSections.editionId === editionId ? loadedSections.list : undefined;
  useEffect(() => {
    if (!editionId) return;
    let alive = true;
    source.sections(editionId).then(
      (list) => alive && setLoadedSections({ editionId, list }),
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [editionId, source]);

  const readable = useMemo(() => sections?.filter((s) => s.has_text) ?? [], [sections]);
  const names = useMemo(() => sectionNames(sections ?? []), [sections]);
  const sectionId =
    editionId && readable.find((s) => s.id === place.section?.[editionId])
      ? place.section?.[editionId]
      : readable[0]?.id;
  const at = readable.findIndex((s) => s.id === sectionId);
  const current = readable[at];

  // This edition's highlights and bookmarks, from this device's database.
  const editionMarks = useStoreQuery(
    () => (editionId ? store.study.marks({ editionId }) : Promise.resolve([])),
    [editionId],
  );
  const painted = useMemo(() => {
    const passages = content?.passages ?? [];
    const highlights = (editionMarks ?? []).filter((m) => m.kind === 'highlight');
    const color = new Map(highlights.map((m) => [m.id, m.color ?? '#d9b25a']));
    // Oldest first, so a newer highlight over an older one shows on top.
    const ordered = [...highlights].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const segments = anchorSegments(
      passages,
      ordered.map((m) => ({
        id: m.id,
        start: { passageId: m.start_passage_id, offset: m.start_offset },
        end: { passageId: m.end_passage_id, offset: m.end_offset },
      })),
    );
    const out = new Map<string, PaintedHighlight[]>();
    for (const [pid, list] of segments)
      out.set(
        pid,
        list.map((g) => ({
          id: g.anchorId,
          start: g.start,
          end: g.end,
          color: color.get(g.anchorId) as string,
        })),
      );
    const bookmarks = new Map<string, Mark>();
    for (const m of editionMarks ?? [])
      if (m.kind === 'bookmark') bookmarks.set(m.start_passage_id, m);
    return { highlights: out, bookmarks };
  }, [content, editionMarks]);
  // An uploaded PDF can be shown as its pages.
  const hasPages = Boolean(edition?.uploaded && content && Object.keys(content.pages).length > 0);
  const editingMark = editionMarks?.find((m) => m.id === editing?.id);

  // Bibles: pick a book, then a chapter. Other works: one list of sections.
  const books = useMemo(() => (sections ?? []).filter((s) => s.kind === 'book'), [sections]);
  const bookOf = (s: Section | undefined) => (s?.kind === 'chapter' ? s.parent_id : null);
  const currentBook = bookOf(current);
  const chapters = useMemo(
    () => readable.filter((s) => currentBook && s.parent_id === currentBook),
    [readable, currentBook],
  );

  const shownSection = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: textReload loads the section again after a correction
  useEffect(() => {
    if (!editionId || !sectionId) return;
    let alive = true;
    // Reloading after a correction keeps the text shown until the new one comes.
    const key = `${editionId}:${sectionId}`;
    if (shownSection.current !== key) setContent(undefined);
    shownSection.current = key;
    setError(null);
    // A reply for a section no longer shown is dropped.
    source.passages(editionId, sectionId).then(
      (c) => alive && setContent(c),
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [editionId, sectionId, source, textReload]);

  // After a jump or a search hit, bring the passage into view and mark it.
  // Without one, return to where reading stopped in this section (any device).
  const restored = useRef<string | null>(null);
  useEffect(() => {
    if (!content || !editionId || !sectionId) return;
    if (target) {
      const t = CSS.escape(target);
      const el = document.querySelector<HTMLElement>(
        `.reader-text [data-key="${t}"], .reader-text [data-passage-id="${t}"]`,
      );
      el?.scrollIntoView({ block: 'center' });
      if (jump && el) {
        el.classList.remove('flash');
        void el.offsetWidth; // restart the animation
        el.classList.add('flash');
      }
      return;
    }
    if (restored.current === sectionId) return;
    restored.current = sectionId;
    void store.study.position(editionId).then((p) => {
      if (!p || p.section_id !== sectionId) return;
      document
        .querySelector(`.reader-text [data-passage-id="${CSS.escape(p.passage_id)}"]`)
        ?.scrollIntoView({ block: 'start' });
    });
  }, [content, target, jump, editionId, sectionId, store]);

  // Remember the first passage in view, a moment after scrolling stops.
  useEffect(() => {
    if (!textRoot || !content || !editionId || !sectionId) return;
    let timer: number | undefined;
    const save = () => {
      const top = textRoot.getBoundingClientRect().top;
      const first = [...textRoot.querySelectorAll<HTMLElement>('[data-passage-id]')].find(
        (el) => el.getBoundingClientRect().bottom > top + 8,
      );
      const passageId = first?.dataset.passageId;
      if (passageId)
        void store.study.savePosition({
          edition_id: editionId,
          section_id: sectionId,
          passage_id: passageId,
          char_offset: 0,
        });
    };
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 1200);
    };
    textRoot.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      textRoot.removeEventListener('scroll', onScroll);
    };
  }, [textRoot, content, editionId, sectionId, store]);

  const go = (next: Place, passageKey: string | null = null) => {
    setElsewhere(false);
    setMarksOpen(false);
    setDownloadsOpen(false);
    setShelfOpen(false);
    setEditing(null);
    const merged = { ...place, ...next, section: { ...place.section, ...next.section } };
    setPlace(merged);
    setTarget(passageKey);
    if (passageKey) setJump((n) => n + 1);
    localStorage.setItem(PLACE, JSON.stringify(merged));
    if (!passageKey) document.querySelector('.reader-text')?.scrollTo({ top: 0 });
  };
  const goSection = (id: string | undefined) => {
    setNotice(null);
    if (editionId && id) go({ section: { [editionId]: id } });
  };

  /**
   * The reader's tool panels share one place: opening one closes the others,
   * and going somewhere from the reference box closes them all, so what was
   * asked for is what shows.
   */
  const closePanels = () => {
    setAskOpen(false);
    setDownloadsOpen(false);
    setMarksOpen(false);
    setElsewhere(false);
    setShelfOpen(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = query.trim();
    if (!text || !editionId) return;
    setNotice(null);
    closePanels();
    if (parseReference(text)) {
      try {
        const found = await source.locate(editionId, text);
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
    source.search(text, scope === 'edition' ? editionId : undefined).then(
      (r) => setResults({ query: text, scope, hits: r.hits, counts: r.counts, offline: r.offline }),
      (err) => {
        setResults(null);
        setNotice(errorText(err));
      },
    );
  };

  /** Open an edition where reading last stopped in it, on this or another device. */
  const openEdition = async (id: string) => {
    setNotice(null);
    const p = await store.study.position(id);
    if (p?.section_id) go({ edition: id, section: { [id]: p.section_id } }, p.passage_id);
    else go({ edition: id });
  };
  const openPosition = (p: ReadingPosition) =>
    p.section_id
      ? go({ edition: p.edition_id, section: { [p.edition_id]: p.section_id } }, p.passage_id)
      : go({ edition: p.edition_id });
  const openMark = (m: Mark) => {
    if (m.section_id)
      go({ edition: m.edition_id, section: { [m.edition_id]: m.section_id } }, m.start_passage_id);
    else go({ edition: m.edition_id });
  };
  // A citation in the writing pane opens its passage here.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(
    () =>
      onOpenInReader((t) => {
        setNotice(null);
        setAskOpen(false);
        if (t.sectionId)
          goRef.current(
            { edition: t.editionId, section: { [t.editionId]: t.sectionId } },
            t.passageId,
          );
        else goRef.current({ edition: t.editionId });
      }),
    [],
  );

  /** Tapping a highlight (with nothing selected) opens it for editing. */
  const onTextClick = (e: MouseEvent<HTMLDivElement>) => {
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-highlight], [data-bookmark]');
    if (!el || !textRoot) return;
    const id = el.dataset.highlight ?? el.dataset.bookmark;
    if (!id) return;
    const box = textRoot.getBoundingClientRect();
    setEditing({
      id,
      top: el.getBoundingClientRect().bottom - box.top + textRoot.scrollTop + 6,
    });
  };

  const openHit = (hit: SearchHit) => {
    setNotice(null);
    go({ edition: hit.edition_id, section: { [hit.edition_id]: hit.section_id } }, hit.passage_key);
  };

  const groups = useMemo(() => {
    const g: [string, Edition[]][] = [
      ['Your shelf', []],
      ['Scripture', []],
      ['Church Fathers', []],
      ['Commentaries', []],
      ['Theology and devotion', []],
      ['Other', []],
    ];
    const order = ['scripture', 'patristic', 'commentary', 'theology'];
    for (const e of editions ?? []) {
      if (e.uploaded) {
        g[0]?.[1].push(e);
        continue;
      }
      const i = order.indexOf(e.work_kind);
      g[i < 0 ? 5 : i + 1]?.[1].push(e);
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
          onChange={(e) => void openEdition(e.target.value)}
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
          aria-pressed={downloadsOpen}
          onClick={() => {
            closePanels();
            setDownloadsOpen(!downloadsOpen);
          }}
          title="Download editions to read and search them without a connection"
        >
          {editionId && downloading.has(editionId)
            ? `${Math.round((downloading.get(editionId) ?? 0) * 100)}%`
            : downloaded?.some((d) => d.id === editionId && d.latest_version)
              ? 'Update'
              : downloaded?.some((d) => d.id === editionId)
                ? '✓ Offline'
                : 'Offline'}
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={marksOpen}
          onClick={() => {
            closePanels();
            setMarksOpen(!marksOpen);
          }}
          title="Your highlights, bookmarks and where you stopped reading"
        >
          Marks
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={askOpen}
          onClick={() => {
            closePanels();
            setAskOpen(!askOpen);
            setAskUsed(true);
          }}
          title="Ask a question, answered from passages in the library"
        >
          Ask
        </button>
        <button
          type="button"
          className="quiet"
          aria-pressed={elsewhere}
          onClick={() => {
            closePanels();
            setElsewhere(!elsewhere);
          }}
          title="Authors and works the library links to but does not hold"
        >
          Elsewhere
        </button>
        {hasPages && (
          <button
            type="button"
            className="quiet"
            aria-pressed={pagesOpen}
            onClick={() => {
              setPagesOpen(!pagesOpen);
              setChecking(null);
            }}
            title="The pages of the original file, with your highlights"
          >
            Pages
          </button>
        )}
        {hasPages && edition?.uploaded && (
          <button
            type="button"
            className="quiet"
            aria-pressed={Boolean(checking)}
            onClick={() => setChecking(checking ? null : { start: null })}
            title="Check the text against the original pages, and correct it"
          >
            Check text
          </button>
        )}
        <button
          type="button"
          className="quiet"
          aria-pressed={shelfOpen}
          onClick={() => {
            closePanels();
            setShelfOpen(!shelfOpen);
          }}
          title="Books and papers you upload for yourself"
        >
          Shelf
        </button>
      </div>

      {offline && (
        <p className="reader-notice" role="status">
          Offline: showing the editions downloaded to this device.
        </p>
      )}
      {notice && (
        <p className="reader-notice" role="status">
          {notice}
        </p>
      )}

      {askUsed && (
        <div className="ask-wrap" hidden={!askOpen}>
          <Ask
            editionId={editionId}
            editionLabel={edition?.abbreviation ?? undefined}
            onClose={() => setAskOpen(false)}
          />
        </div>
      )}
      {askOpen ? null : shelfOpen ? (
        <Shelf
          offline={offline}
          onChanged={reloadEditions}
          onClose={() => setShelfOpen(false)}
          onOpen={(id) => {
            setShelfOpen(false);
            void openEdition(id);
          }}
        />
      ) : downloadsOpen ? (
        <Downloads
          editions={editions ?? []}
          groups={groups}
          editionId={editionId}
          offline={offline}
          onClose={() => setDownloadsOpen(false)}
        />
      ) : marksOpen ? (
        <Marks
          editions={editions ?? []}
          editionId={editionId}
          onOpenMark={openMark}
          onOpenPosition={openPosition}
          onClose={() => setMarksOpen(false)}
        />
      ) : elsewhere ? (
        <Elsewhere onClose={() => setElsewhere(false)} />
      ) : checking && hasPages && editionId && sectionId && !results ? (
        <div className="reader-text">
          <CheckText
            key={`${editionId}:${sectionId}`}
            editionId={editionId}
            sectionId={sectionId}
            startAt={checking.start}
            onChanged={() => setTextReload((n) => n + 1)}
            onClose={() => setChecking(null)}
          />
        </div>
      ) : pagesOpen && hasPages && editionId && sectionId && !results ? (
        <div className="reader-text">
          <PageView
            editionId={editionId}
            sectionId={sectionId}
            highlights={painted.highlights}
            onOpenPassage={(pid) => {
              setPagesOpen(false);
              go({ edition: editionId, section: { [editionId]: sectionId } }, pid);
            }}
          />
        </div>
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
        // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: highlights are reached by keyboard through the Marks list
        <div
          className="reader-text"
          lang={edition?.language}
          ref={setTextRoot}
          onClick={onTextClick}
        >
          {error && <p className="muted">{error}</p>}
          {editions?.length === 0 && (
            <p className="muted">
              The library is empty. Import texts with the importer (see docs/operations.md).
            </p>
          )}
          {content?.passages.some((p) => p.text_status === 'ocr_unreviewed') && (
            <p className="reader-notice ocr-notice" role="note">
              This text was read from a scan by text recognition and has not been checked. Uncertain
              passages are underlined; check quotations against the page
              {hasPages ? ' (Check text shows each passage beside its page)' : ''}.
            </p>
          )}
          {content && edition && (
            <Passages
              {...content}
              target={target}
              highlights={painted.highlights}
              bookmarks={painted.bookmarks}
            />
          )}
          {editingMark && editing && (
            <MarkEditor mark={editingMark} top={editing.top} onClose={() => setEditing(null)} />
          )}
          {content && edition && (
            <SelectionBar
              root={textRoot}
              passages={content.passages}
              pages={content.pages}
              edition={edition}
              sectionId={sectionId ?? null}
              sectionName={names.get(current?.id ?? '') ?? current?.label ?? current?.title ?? ''}
            />
          )}
          {content && editionId && sectionId && (
            <CitedHere editionId={editionId} sectionId={sectionId} />
          )}
          {edition && <Credit edition={edition} />}
        </div>
      )}
    </section>
  );
}

/** Text recognition was unsure of this passage (3.2). */
const doubtful = (p: Passage) =>
  p.text_status === 'ocr_unreviewed' && (p.ocr_confidence ?? 1) < LOW_CONFIDENCE;
const LOW_CONFIDENCE = 0.9;

interface SearchState {
  query: string;
  scope: 'edition' | 'library';
  hits: SearchHit[] | null;
  counts: Record<string, number>;
  /** Searched on this device (no connection): downloaded editions only, whole-word prefixes. */
  offline?: boolean;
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
  const related = (state.hits ?? []).filter((h) => h.match === 'meaning').length;
  const where = (h: SearchHit) => {
    if (h.section_ref && /^[1-4]?[A-Z][A-Za-z]*\.\d+$/.test(h.section_ref)) {
      const verse = h.passage_key.split('.').at(-1);
      // A match by meaning covers several verses (its chunk): show them all.
      const end = h.end_passage_key?.split('.');
      const sameChapter =
        end && end.slice(0, -1).join('.') === h.passage_key.split('.').slice(0, -1).join('.');
      const to = end ? (sameChapter ? `–${end.at(-1)}` : ` – ${end.slice(1).join(':')}`) : '';
      return `${h.parent_label ?? ''} ${h.section_label ?? ''}${h.kind === 'verse' ? `:${verse}${to}` : ''}`.trim();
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
            {state.offline && 'Offline, in downloaded editions: '}
            {total === 0
              ? 'No passage has these words'
              : `${total} passage${total === 1 ? '' : 's'} with these words`}
            {total > state.hits.length ? `; the ${state.hits.length} best matches` : ''}
            {related > 0 && `; ${related} related in meaning`}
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
                    {h.match === 'meaning' && (
                      <span
                        className="badge hit-meaning"
                        title="Found by meaning: it may not contain your words"
                      >
                        related
                      </span>
                    )}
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
  highlights,
  bookmarks,
}: {
  passages: Passage[];
  pages: Record<string, string | null>;
  target: string | null;
  highlights: Map<string, PaintedHighlight[]>;
  bookmarks: Map<string, Mark>;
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
              <PassageText
                text={b.heading.text}
                markup={b.heading.markup}
                pageLabel={pageLabel}
                highlights={highlights.get(b.heading.id)}
              />
            </h3>
          );
        }
        return (
          <p key={b.key} className={b.poetry ? 'reader-p poetry' : 'reader-p'}>
            {b.verses.map((v) => (
              <span
                key={v.id}
                className={`${v.passage_key === target || v.id === target ? 'passage target' : 'passage'}${doubtful(v) ? ' ocr-doubt' : ''}`}
                title={
                  doubtful(v)
                    ? `Read by text recognition with low confidence (${Math.round((v.ocr_confidence ?? 0) * 100)}%): check it against the page`
                    : undefined
                }
                data-key={v.passage_key}
                data-passage-id={v.id}
              >
                {bookmarks.has(v.id) && (
                  <button
                    type="button"
                    className="bookmark-ribbon"
                    data-nontext
                    data-bookmark={bookmarks.get(v.id)?.id}
                    title={bookmarks.get(v.id)?.title ?? 'Bookmark'}
                    aria-label={`Bookmark: ${bookmarks.get(v.id)?.title ?? ''}`}
                  />
                )}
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
                  highlights={highlights.get(v.id)}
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
