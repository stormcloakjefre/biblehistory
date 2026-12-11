import { anchorSegments, formatReference, parseReference, timelineFor } from '@rlw/core';
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Columns2,
  Download,
  Ellipsis,
  History,
  Info,
  ListCollapse,
  ScanText,
  Search as SearchIcon,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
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
import { Menu, MenuItem } from '../Menu.tsx';
import { PanelHeader } from '../PanelHeader.tsx';
import { useSession, useStoreQuery } from '../session.ts';
import { Ask, runResearch } from './Ask.tsx';
import { useAiAvailable } from './aiStatus.ts';
import { CheckText } from './CheckText.tsx';
import { CitedHere } from './CitedHere.tsx';
import { Downloads, useDownloading } from './Downloads.tsx';
import { Elsewhere } from './Elsewhere.tsx';
import { Guide } from './Guide.tsx';
import { Library, shelvesOf, stack } from './Library.tsx';
import { MarkEditor } from './MarkEditor.tsx';
import { Marks } from './Marks.tsx';
import { onOpenInReader } from './navigate.ts';
import { PageView } from './PageView.tsx';
import { Parallel, parallelChoices, useParallelEdition } from './Parallel.tsx';
import { Passages } from './Passages.tsx';
import type { PaintedHighlight } from './PassageText.tsx';
import { firstShown, usePaging, useReadingMode } from './paging.ts';
import {
  forgetGuideRef,
  openTimeline,
  setPanel,
  useGuideRef,
  useReaderPanel,
  useTimelineFocus,
  useWordStrong,
} from './panels.ts';
import { GhostSelect, ReadingProgress, TextSizeMenu, useTextSize } from './ReaderTools.tsx';
import { noteReading } from './recent.ts';
import { SelectionBar } from './SelectionBar.tsx';
import { Shelf } from './Shelf.tsx';
import { LibrarySource } from './source.ts';
import { Timeline } from './Timeline.tsx';
import { WordStudy } from './WordStudy.tsx';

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
/**
 * Where the reader is in the whole book, in pages. Only the current section is
 * laid out, so the other sections' page counts are worked out from their
 * length in characters and the characters per page measured here. The
 * measurement is taken from sections at least three pages long (a short one's
 * part-empty last page would skew it) and kept while the book stays open.
 * Null when the sections' lengths aren't known (offline copies).
 */
function useBookPage(
  editionId: string | undefined,
  readable: Section[],
  at: number,
  page: number,
  count: number,
): { page: number; count: number } | null {
  const measured = useRef<{ editionId?: string; perPage: number }>({ perPage: 0 });
  if (measured.current.editionId !== editionId) measured.current = { editionId, perPage: 0 };
  const here = readable[at]?.chars ?? 0;
  if (count >= 3 && here > 0) measured.current.perPage = here / (count - 0.5);
  const perPage = measured.current.perPage || (count > 0 && here > 0 ? here / count : 0);
  if (!perPage || at < 0 || readable.some((s) => s.chars === undefined)) return null;
  let before = 0;
  let total = 0;
  for (const [i, s] of readable.entries()) {
    if (i < at) before += Math.max(1, Math.ceil((s.chars ?? 0) / perPage));
    total += Math.max(1, Math.ceil((s.chars ?? 0) / perPage));
  }
  const current = before + page + 1;
  return {
    page: current,
    count: Math.max(total - Math.max(1, Math.ceil(here / perPage)) + count, current),
  };
}

const TIP_KEY = 'rlw:tip-select';

/** A one-time hint that selecting text is how marks are made. */
function SelectTip() {
  const [shown, setShown] = useState(() => {
    try {
      return localStorage.getItem(TIP_KEY) !== 'done';
    } catch {
      return false;
    }
  });
  if (!shown) return null;
  return (
    <p className="reader-tip" role="note">
      <span className="reader-tip-text">
        Select any words to <strong>highlight</strong> them, add a <strong>note</strong>, or{' '}
        <strong>bookmark</strong> the place. Your marks are listed under Marks.
      </span>
      <button
        type="button"
        className="quiet"
        onClick={(e) => {
          e.stopPropagation();
          try {
            localStorage.setItem(TIP_KEY, 'done');
          } catch {}
          setShown(false);
        }}
      >
        Got it
      </button>
    </p>
  );
}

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
  /** On a narrow reader the find field is behind a button. */
  const [findOpen, setFindOpen] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<SearchState | null>(null);
  const [textRoot, setTextRoot] = useState<HTMLDivElement | null>(null);
  /** Which section the text in `content` belongs to (it lags a render behind a move). */
  const [loaded, setLoaded] = useState<string | null>(null);
  /** The text's own box inside the frame: what turns, in page mode. */
  const [flow, setFlow] = useState<HTMLDivElement | null>(null);
  /** The tool panel showing in place of the text, if any (shared with the sidebar). */
  const panel = useReaderPanel();
  /** The passage the Passage Guide was opened for; otherwise it follows the reader. */
  const guideRef = useGuideRef();
  const wordStrong = useWordStrong();
  // Closing the guide forgets its passage, so it next opens where the reader is.
  useEffect(() => {
    if (panel !== 'guide' && guideRef) forgetGuideRef();
  }, [panel, guideRef]);
  /** The verse at the top of the text, for the Passage Guide. */
  const [atVerse, setAtVerse] = useState<string | null>(null);
  /** Room for a tool beside the text (Read only, a large screen): measured, not guessed. */
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  useEffect(() => {
    if (!frame) return;
    const ro = new ResizeObserver(([e]) => setFrameWidth(e?.contentRect.width ?? 0));
    ro.observe(frame);
    return () => ro.disconnect();
  }, [frame]);
  const roomy = frameWidth >= 960;
  /** Ask (4.2) is kept mounted once used, so a conversation survives a look at its evidence. */
  const [askUsed, setAskUsed] = useState(false);
  if (panel === 'ask' && !askUsed) setAskUsed(true);
  /** Showing the original pages of a PDF instead of the text (3.1). */
  const [pagesOpen, setPagesOpen] = useState(false);
  /** Checking the text against the pages (3.3); the passage to start at, if any. */
  const [checking, setChecking] = useState<{ start: string | null } | null>(null);
  /** Bumped after a correction, to load the section's text again. */
  const [textReload, setTextReload] = useState(0);
  const [editing, setEditing] = useState<{ id: string; top: number } | null>(null);
  const { store } = useSession();
  const source = useMemo(() => new LibrarySource(store.offline), [store]);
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
  // Continue reading, in the library: this book, at this section.
  useEffect(() => {
    if (!editionId || !current) return;
    noteReading({
      id: editionId,
      section: current.id,
      label: names.get(current.id) ?? current.title ?? '',
      progress: readable.length > 1 ? at / (readable.length - 1) : 1,
    });
  }, [editionId, current, names, at, readable.length]);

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
  const bookName = (() => {
    const b = books.find((x) => x.id === currentBook);
    return b?.label ?? b?.title ?? '';
  })();
  const chapters = useMemo(
    () => readable.filter((s) => currentBook && s.parent_id === currentBook),
    [readable, currentBook],
  );

  const textSize = useTextSize();
  const ai = useAiAvailable();
  const titleOf = (s: Section) =>
    s.kind === 'chapter' && currentBook
      ? (names.get(s.id) ?? s.label ?? '')
      : (s.title ?? names.get(s.id)?.split(' › ').at(-1) ?? s.label ?? '');
  const offlineState = !editionId
    ? ''
    : downloading.has(editionId)
      ? `Downloading ${Math.round((downloading.get(editionId) ?? 0) * 100)}%`
      : downloaded?.some((d) => d.id === editionId && d.latest_version)
        ? 'Update download'
        : downloaded?.some((d) => d.id === editionId)
          ? 'Downloaded'
          : 'Download for offline';

  /** A second Bible edition beside the text (parallel editions), when there is room. */
  const [parallelId, setParallelId] = useParallelEdition();
  const parallelOptions = parallelChoices(editions ?? [], editionId);
  const parallelEdition = parallelOptions.find((e) => e.id === parallelId);
  const canParallel =
    edition?.work_kind === 'scripture' &&
    current?.kind === 'chapter' &&
    Boolean(current.canon_ref) &&
    parallelOptions.length > 0 &&
    frameWidth >= 640;
  const parallel = canParallel && parallelEdition ? parallelEdition : null;
  /** Marks, Ask and Outside sources open beside the text when there is room, so you
   * can read a passage and your notes on it together; the rest take the text's place. */
  const docked =
    (parallel ? frameWidth >= 1320 : roomy) &&
    (panel === 'marks' ||
      panel === 'ask' ||
      panel === 'elsewhere' ||
      panel === 'guide' ||
      panel === 'word');
  /** The panel in the text's place, if any. */
  const shown = docked ? null : panel;

  /** The text itself is showing (not a panel, the pages, a check or search results). */
  const showingText =
    shown === null &&
    !results &&
    !(hasPages && sectionId && (checking || pagesOpen)) &&
    Boolean(content);

  /** Book and chapter controls mean something only while the text is showing. */
  const navigating = shown === null && !results;

  /** Pages (the default) or scrolling, chosen in the text size menu. */
  const reading = useReadingMode();
  const paged = reading.mode === 'pages' && showingText;
  /** Turning past either end goes to the next or previous section (set below). */
  const edges = useRef({ next: () => {}, prev: () => {} });
  const paging = usePaging({
    enabled: paged,
    outer: textRoot,
    flow,
    contentKey: `${editionId}:${sectionId}`,
    ready: Boolean(content) && loaded === `${editionId}:${sectionId}`,
    onPastEnd: useCallback(() => edges.current.next(), []),
    onBeforeStart: useCallback(() => edges.current.prev(), []),
  });
  const reveal = paging.reveal;
  const bookPage = useBookPage(editionId, readable, at, paging.page, paging.count);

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
      (c) => {
        if (!alive) return;
        setContent(c);
        setLoaded(key);
      },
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
      if (paged) reveal(el);
      else el?.scrollIntoView({ block: 'center' });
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
      const el = document.querySelector(
        `.reader-text [data-passage-id="${CSS.escape(p.passage_id)}"]`,
      );
      if (paged) reveal(el);
      else el?.scrollIntoView({ block: 'start' });
    });
  }, [content, target, jump, editionId, sectionId, store, paged, reveal]);

  // Remember the first passage in view, a moment after scrolling stops.
  useEffect(() => {
    const box = paged ? flow : textRoot;
    if (!box || !content || !editionId || !sectionId) return;
    let timer: number | undefined;
    const first = requestAnimationFrame(() =>
      setAtVerse(firstShown(box, paged)?.dataset.canon ?? null),
    );
    const save = () => {
      const lead = firstShown(box, paged);
      setAtVerse(lead?.dataset.canon ?? null);
      const passageId = lead?.dataset.passageId;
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
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(first);
      window.clearTimeout(timer);
      box.removeEventListener('scroll', onScroll);
    };
  }, [textRoot, flow, paged, content, editionId, sectionId, store]);

  const followBox = useMemo(
    () => ({ box: paged ? flow : textRoot, across: paged }),
    [paged, flow, textRoot],
  );

  const go = (next: Place, passageKey: string | null = null) => {
    if (panel !== 'ask' && !docked) setPanel(null);
    setEditing(null);
    const merged = { ...place, ...next, section: { ...place.section, ...next.section } };
    setPlace(merged);
    setTarget(passageKey);
    if (passageKey) setJump((n) => n + 1);
    localStorage.setItem(PLACE, JSON.stringify(merged));
    if (!passageKey && !paged) document.querySelector('.reader-text')?.scrollTo({ top: 0 });
  };
  const goSection = (id: string | undefined) => {
    setNotice(null);
    if (editionId && id) go({ section: { [editionId]: id } });
  };
  edges.current = {
    next: () => {
      if (at >= 0 && at < readable.length - 1) goSection(readable[at + 1]?.id);
    },
    prev: () => {
      if (at > 0) goSection(readable[at - 1]?.id);
    },
  };

  /**
   * The reader's tool panels share one place: opening one closes the others,
   * and going somewhere from the reference box closes them all, so what was
   * asked for is what shows.
   */
  const closePanels = () => setPanel(null);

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
  const dockedRef = useRef(docked);
  dockedRef.current = docked;
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(
    () =>
      onOpenInReader((t) => {
        setNotice(null);
        // A tool beside the text stays; one in the text's place makes way.
        if (!dockedRef.current) setPanel(null);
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
    if (!el && paged && !(e.target as HTMLElement).closest('a, button')) paging.tap(e);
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

  const groups = useMemo(() => shelvesOf(editions ?? []), [editions]);
  const timelineFocus = useTimelineFocus();
  /** Where this book stands on the timeline: its author, or else the event it tells of. */
  const onTimeline = useMemo(() => {
    if (!edition) return null;
    const { people, events } = timelineFor(edition);
    const who = people[0];
    if (who) return { id: who.id, label: `${who.name}, ${who.dates}` };
    const what = events[0];
    return what ? { id: what.id, label: `${what.title}, ${what.dates}` } : null;
  }, [edition]);

  /** Ask stays mounted once used, wherever it shows, so a conversation survives. */
  const askBlock = askUsed && (
    <div className="ask-wrap" hidden={panel !== 'ask'}>
      <Ask
        editionId={editionId}
        editionLabel={edition?.abbreviation ?? undefined}
        onClose={closePanels}
      />
    </div>
  );

  return (
    <section
      ref={setFrame}
      className="pane reader"
      aria-label="Source reader"
      style={{ '--reader-scale': textSize.scale } as CSSProperties}
    >
      <div className="pane-head reader-bar" data-find={findOpen || undefined}>
        <GhostSelect
          label="Edition"
          className="reader-edition"
          shown={
            edition
              ? edition.work_kind === 'scripture' && edition.abbreviation
                ? edition.abbreviation
                : edition.title
              : 'Choose a book'
          }
          title={edition?.title}
          value={editionId ?? ''}
          onChange={(e) => void openEdition(e.target.value)}
        >
          {groups.flatMap(([label, list]) => {
            // As in the library: a multi-volume work is its own group of volumes.
            const items = stack(list);
            const singles = items.flatMap((i) => ('book' in i ? [i.book] : []));
            const option = (e: Edition, text: string) => (
              <option key={e.id} value={e.id}>
                {text}
              </option>
            );
            return [
              singles.length > 0 && (
                <optgroup key={label} label={label}>
                  {singles.map((e) =>
                    option(
                      e,
                      e.work_kind === 'scripture' && e.abbreviation
                        ? `${e.abbreviation} — ${e.title}`
                        : e.title,
                    ),
                  )}
                </optgroup>
              ),
              ...items.flatMap((i) =>
                'series' in i
                  ? [
                      <optgroup key={`${label}/${i.series}`} label={i.series}>
                        {i.volumes.map((e) =>
                          option(e, e.volume ? `Vol. ${e.volume}: ${e.title}` : e.title),
                        )}
                      </optgroup>,
                    ]
                  : [],
              ),
            ];
          })}
        </GhostSelect>
        {/* Where you are in the book: only while the text is what is showing. */}
        {navigating && (
          <span className="reader-place">
            <button
              type="button"
              className="quiet icon-button"
              aria-label="Previous section"
              disabled={at <= 0}
              onClick={() => goSection(readable[at - 1]?.id)}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            {books.length > 0 && currentBook ? (
              <>
                <GhostSelect
                  label="Book"
                  className="reader-book"
                  shown={bookName}
                  value={currentBook}
                  onChange={(e) =>
                    goSection(readable.find((s) => s.parent_id === e.target.value)?.id)
                  }
                >
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title ?? b.label}
                    </option>
                  ))}
                </GhostSelect>
                <GhostSelect
                  label="Chapter"
                  className="reader-chapter"
                  shown={current?.label ?? ''}
                  value={sectionId ?? ''}
                  onChange={(e) => goSection(e.target.value)}
                >
                  {chapters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </GhostSelect>
              </>
            ) : (
              <GhostSelect
                label="Section"
                className="reader-section"
                shown={(sectionId && names.get(sectionId)?.split(' › ').at(-1)) || ''}
                value={sectionId ?? ''}
                onChange={(e) => goSection(e.target.value)}
              >
                {readable.map((s) => (
                  <option key={s.id} value={s.id}>
                    {names.get(s.id)}
                  </option>
                ))}
              </GhostSelect>
            )}
            <button
              type="button"
              className="quiet icon-button"
              aria-label="Next section"
              disabled={at < 0 || at >= readable.length - 1}
              onClick={() => goSection(readable[at + 1]?.id)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </span>
        )}
        {canParallel && navigating && (
          <button
            type="button"
            className="quiet icon-button reader-parallel-toggle"
            aria-pressed={Boolean(parallel)}
            aria-label={parallel ? 'Close parallel edition' : 'Parallel edition'}
            title="Read another edition beside this one"
            onClick={() => setParallelId(parallel ? '' : (parallelOptions[0]?.id ?? ''))}
          >
            <Columns2 size={17} aria-hidden="true" />
          </button>
        )}
        {hasPages && navigating && (
          <button
            type="button"
            className="quiet reader-pages"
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
        <search className="reader-find">
          <form onSubmit={submit}>
            <SearchIcon size={16} aria-hidden="true" />
            <input
              ref={findInput}
              type="search"
              aria-label="Go to a reference or search"
              placeholder="Go to Jn 3:5, or search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="go"
            />
          </form>
        </search>
        <button
          type="button"
          className="quiet icon-button find-toggle"
          aria-label={findOpen ? 'Close search' : 'Find a passage'}
          aria-expanded={findOpen}
          onClick={() => {
            setFindOpen(!findOpen);
            if (!findOpen) requestAnimationFrame(() => findInput.current?.focus());
          }}
        >
          {findOpen ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <SearchIcon size={18} aria-hidden="true" />
          )}
        </button>
        <span className="reader-tools">
          <TextSizeMenu size={textSize} reading={reading} />
          <Menu
            label="More for this edition"
            buttonClassName="quiet icon-button"
            button={<Ellipsis size={20} aria-hidden="true" />}
          >
            {(close) => (
              <>
                {editionId && (
                  <MenuItem
                    icon={
                      offlineState === 'Downloaded' ? (
                        <CircleCheck size={16} />
                      ) : (
                        <Download size={16} />
                      )
                    }
                    hint={
                      offlineState === 'Downloaded'
                        ? 'On this device: opens and searches offline'
                        : offlineState === 'Update download'
                          ? 'A newer version of this edition is available'
                          : offlineState.startsWith('Downloading')
                            ? 'In progress'
                            : 'Read and search this edition without a connection'
                    }
                    onSelect={() => {
                      close();
                      setPanel('downloads');
                    }}
                  >
                    {offlineState === 'Downloaded' ? 'Downloaded for offline' : offlineState}
                  </MenuItem>
                )}
                {hasPages && edition?.uploaded && (
                  <MenuItem
                    icon={<ScanText size={16} />}
                    hint="Compare the text with the original pages, and correct it"
                    onSelect={() => {
                      close();
                      setChecking(checking ? null : { start: null });
                    }}
                  >
                    {checking ? 'Stop checking the text' : 'Check text'}
                  </MenuItem>
                )}
                {sectionId && current && ai !== false && (
                  <MenuItem
                    icon={<ListCollapse size={16} />}
                    hint="A summary of this section from its own words (AI)"
                    onSelect={() => {
                      close();
                      runResearch(
                        { kind: 'summarize', section_id: sectionId },
                        `Summarise ${[edition?.abbreviation, names.get(sectionId) ?? current.label ?? current.title].filter(Boolean).join(' ')}`,
                      );
                    }}
                  >
                    Summarise this section
                  </MenuItem>
                )}
                {onTimeline && (
                  <MenuItem
                    icon={<History size={16} />}
                    hint={onTimeline.label}
                    onSelect={() => {
                      close();
                      openTimeline(onTimeline.id);
                    }}
                  >
                    See on the timeline
                  </MenuItem>
                )}
                {edition && (
                  <MenuItem
                    icon={<Info size={16} />}
                    hint="Source, licence and attribution"
                    onSelect={() => {
                      close();
                      setPanel(null);
                      setResults(null);
                      setPagesOpen(false);
                      setChecking(null);
                      requestAnimationFrame(() =>
                        document
                          .querySelector('.reader .reader-credit')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
                      );
                    }}
                  >
                    About this edition
                  </MenuItem>
                )}
              </>
            )}
          </Menu>
        </span>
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

      {showingText && (
        <ReadingProgress
          root={paged ? flow : textRoot}
          across={paged}
          key={`${editionId}:${sectionId}:${reading.mode}`}
        />
      )}
      <div className="reader-body">
        <div className="reader-main">
          {!roomy && askBlock}
          {shown === 'ask' ? null : shown === 'library' ? (
            <Library
              groups={groups}
              editionId={editionId}
              downloaded={new Set((downloaded ?? []).map((d) => d.id))}
              onClose={closePanels}
              onOpen={(id) => {
                closePanels();
                void openEdition(id);
              }}
            />
          ) : shown === 'timeline' ? (
            <Timeline
              editions={editions ?? []}
              focus={timelineFocus}
              onClose={closePanels}
              onOpen={(id) => {
                closePanels();
                void openEdition(id);
              }}
            />
          ) : shown === 'shelf' ? (
            <Shelf
              offline={offline}
              onChanged={reloadEditions}
              onClose={closePanels}
              onOpen={(id) => {
                closePanels();
                void openEdition(id);
              }}
            />
          ) : shown === 'downloads' ? (
            <Downloads
              editions={editions ?? []}
              groups={groups}
              editionId={editionId}
              offline={offline}
              onClose={closePanels}
            />
          ) : shown === 'marks' ? (
            <Marks
              editions={editions ?? []}
              editionId={editionId}
              onOpenMark={openMark}
              onOpenPosition={openPosition}
              onClose={closePanels}
            />
          ) : shown === 'elsewhere' ? (
            <Elsewhere onClose={closePanels} />
          ) : shown === 'guide' ? (
            <Guide
              source={source}
              guideRef={guideRef}
              atRef={atVerse}
              editionId={editionId}
              onOpenMark={openMark}
              onClose={closePanels}
            />
          ) : shown === 'word' ? (
            <WordStudy
              source={source}
              strong={wordStrong}
              editionId={editionId}
              onClose={closePanels}
            />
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
              className={paged ? 'reader-text paged' : 'reader-text'}
              lang={edition?.language}
              ref={setTextRoot}
              onClick={onTextClick}
            >
              {content && <SelectTip />}
              <div ref={setFlow} className={paged ? 'page-flow' : 'text-flow'}>
                {error && <p className="muted">{error}</p>}
                {editions?.length === 0 && (
                  <p className="muted">
                    The library is empty. Import texts with the importer (see docs/operations.md).
                  </p>
                )}
                {content?.passages.some((p) => p.text_status === 'ocr_unreviewed') && (
                  <p className="reader-notice ocr-notice" role="note">
                    This text was read from a scan by text recognition and has not been checked.
                    Uncertain passages are underlined; check quotations against the page
                    {hasPages ? ' (Check text shows each passage beside its page)' : ''}.
                  </p>
                )}
                {current && edition && (
                  <header className="reader-title">
                    <p className="reader-eyebrow">
                      {edition.abbreviation ?? edition.title}
                      {currentBook && books.length > 0 && (
                        <>
                          {' · '}
                          {(() => {
                            const b = books.find((x) => x.id === currentBook);
                            return b?.title ?? b?.label;
                          })()}
                        </>
                      )}
                    </p>
                    <h1>{titleOf(current)}</h1>
                    <p className="reader-where">
                      {chapters.length > 0
                        ? `Chapter ${chapters.indexOf(current) + 1} of ${chapters.length}`
                        : readable.length > 1
                          ? `Section ${at + 1} of ${readable.length}`
                          : null}
                    </p>
                  </header>
                )}
                {content && edition && (
                  <Passages
                    {...content}
                    target={target}
                    highlights={painted.highlights}
                    bookmarks={painted.bookmarks}
                  />
                )}
                {content && editionId && sectionId && (
                  <CitedHere editionId={editionId} sectionId={sectionId} />
                )}
                {edition && <Credit edition={edition} />}
              </div>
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
                  sectionName={
                    names.get(current?.id ?? '') ?? current?.label ?? current?.title ?? ''
                  }
                />
              )}
              {paged && content && (
                <nav className="page-turn" aria-label="Pages">
                  <button
                    type="button"
                    className="quiet icon-button"
                    aria-label={paging.page > 0 ? 'Previous page' : 'Previous section'}
                    disabled={paging.page === 0 && at <= 0}
                    onClick={paging.prev}
                  >
                    ‹
                  </button>
                  <span
                    className="page-count"
                    aria-live="polite"
                    title={`Page ${paging.page + 1} of ${paging.count} in this section`}
                  >
                    {bookPage
                      ? `Page ${bookPage.page} of ${bookPage.count}`
                      : `Page ${paging.page + 1} of ${paging.count}`}
                  </span>
                  <button
                    type="button"
                    className="quiet icon-button"
                    aria-label={paging.page < paging.count - 1 ? 'Next page' : 'Next section'}
                    disabled={
                      paging.page >= paging.count - 1 && (at < 0 || at >= readable.length - 1)
                    }
                    onClick={paging.next}
                  >
                    ›
                  </button>
                </nav>
              )}
            </div>
          )}
        </div>
        {parallel && showingText && editionId && current?.canon_ref && (
          <Parallel
            source={source}
            editions={parallelOptions}
            editionId={parallel.id}
            fromEditionId={editionId}
            chapterRef={current.canon_ref}
            title={titleOf(current)}
            follow={followBox}
            onChoose={setParallelId}
            onClose={() => setParallelId('')}
          />
        )}
        {roomy && (
          <aside className="reader-dock" aria-label="Beside the text" hidden={!docked}>
            {askBlock}
            {panel === 'marks' && (
              <Marks
                editions={editions ?? []}
                editionId={editionId}
                onOpenMark={openMark}
                onOpenPosition={openPosition}
                onClose={closePanels}
              />
            )}
            {panel === 'elsewhere' && <Elsewhere onClose={closePanels} />}
            {panel === 'guide' && (
              <Guide
                source={source}
                guideRef={guideRef}
                atRef={atVerse}
                editionId={editionId}
                onOpenMark={openMark}
                onClose={closePanels}
              />
            )}
            {panel === 'word' && (
              <WordStudy
                source={source}
                strong={wordStrong}
                editionId={editionId}
                onClose={closePanels}
              />
            )}
          </aside>
        )}
      </div>
    </section>
  );
}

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
      <PanelHeader title="Search" onClose={onClose}>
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
      </PanelHeader>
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
