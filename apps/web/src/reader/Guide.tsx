/**
 * The Passage Guide: one place for a verse (or a few, or a chapter). The
 * passage in every Bible in the library, what the library's commentaries,
 * homilies and treatises say about it (the paragraphs that cite it), and
 * your own highlights and writing on it.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  type GuideCrossReference,
  type GuideEdition,
  type GuideMention,
  NetworkError,
} from '../api.ts';
import type { Mark } from '../local/study.ts';
import { PanelHeader } from '../PanelHeader.tsx';
import { useSession, useStoreQuery } from '../session.ts';
import { openDocument } from '../writing/docLinks.ts';
import { openInReader } from './navigate.ts';
import { openGuide, pinGuideRef } from './panels.ts';
import type { LibrarySource } from './source.ts';

type Guide = {
  label: string;
  editions: GuideEdition[];
  discussed: GuideMention[];
  cross_references: GuideCrossReference[];
  offline?: boolean;
};

/** 'John.3.16' → 'John.3.17' (or .15); a chapter or a range stays as it is. */
function stepVerse(ref: string, by: number): string | null {
  const m = /^(.+)\.(\d+)\.(\d+)$/.exec(ref);
  if (!m) return null;
  const v = Number(m[3]) + by;
  return v < 1 ? null : `${m[1]}.${m[2]}.${v}`;
}

/** About 240 characters of the paragraph, around where it cites the passage. */
function excerpt(text: string, at: number): string {
  if (text.length <= 260) return text;
  const from = Math.max(0, Math.min(at - 80, text.length - 240));
  const start = from === 0 ? 0 : text.indexOf(' ', from) + 1;
  const end = text.lastIndexOf(' ', start + 240);
  return `${start > 0 ? '… ' : ''}${text.slice(start, end > start ? end : start + 240)} …`;
}

export function Guide({
  source,
  guideRef,
  atRef,
  editionId,
  onOpenMark,
  onClose,
}: {
  source: LibrarySource;
  /** The passage chosen for the guide, if any. */
  guideRef: string | null;
  /** Otherwise, the verse the reader is at. */
  atRef: string | null;
  editionId: string | undefined;
  onOpenMark: (m: Mark) => void;
  onClose: () => void;
}) {
  const ref = guideRef ?? atRef;
  const [state, setState] = useState<{ ref: string; guide?: Guide; error?: string }>();

  useEffect(() => {
    if (!ref) return;
    let alive = true;
    source.guide(ref, editionId).then(
      (guide) => alive && setState({ ref, guide }),
      (e) =>
        alive &&
        setState({
          ref,
          error:
            e instanceof NetworkError
              ? 'The Passage Guide needs a connection to the library, or this Bible and the study helps downloaded (Downloads).'
              : e instanceof ApiError && e.status === 400
                ? 'This is not a Bible reference.'
                : 'The guide could not be loaded.',
        }),
    );
    return () => {
      alive = false;
    };
  }, [source, ref, editionId]);

  /** Open a passage the guide lists, keeping the guide (when beside the text) on this passage. */
  const open = (target: Parameters<typeof openInReader>[0]) => {
    if (ref) pinGuideRef(ref);
    openInReader(target);
  };

  const guide = state?.ref === ref ? state.guide : undefined;
  const error = state?.ref === ref ? state.error : undefined;
  const reading = guide?.editions.find((e) => e.edition_id === editionId);
  const others = guide?.editions.filter((e) => e.edition_id !== editionId) ?? [];
  const exact = guide?.discussed.filter((d) => d.exact) ?? [];
  const broad = guide?.discussed.filter((d) => !d.exact) ?? [];

  const prev = ref && stepVerse(ref, -1);
  const next = ref && stepVerse(ref, 1);

  return (
    <div className="reader-text guide">
      <PanelHeader title="Passage guide" onClose={onClose} />
      {!ref ? (
        <p className="muted">
          Open a Bible chapter, or select a verse and choose Guide, to see everything the library
          holds on it.
        </p>
      ) : (
        <>
          <div className="guide-ref">
            <button
              type="button"
              className="quiet icon-button"
              aria-label="Previous verse"
              disabled={!prev}
              onClick={() => prev && openGuide(prev)}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <h3 aria-live="polite">{guide?.label ?? ref.replace(/\./g, ' ')}</h3>
            <button
              type="button"
              className="quiet icon-button"
              aria-label="Next verse"
              disabled={!next}
              onClick={() => next && openGuide(next)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          {error && <p className="muted">{error}</p>}
          {!guide && !error && <p className="muted small">Loading…</p>}
          {guide && (
            <>
              {reading && (
                <blockquote className="guide-reading">
                  {reading.passages.map((p) => p.text).join(' ')}
                  <cite>{reading.abbreviation ?? reading.title}</cite>
                </blockquote>
              )}
              <YourNotes guide={guide} onOpenMark={onOpenMark} />
              <section aria-labelledby="guide-discussed">
                <h4 id="guide-discussed">Discussed in the library</h4>
                {guide.offline ? (
                  <p className="muted small">
                    Offline: what the library's other books say about this passage shows once you
                    are connected again.
                  </p>
                ) : guide.discussed.length === 0 ? (
                  <p className="muted small">
                    Nothing in the library cites this passage yet. Commentaries and homilies that
                    mark their Bible references are listed here as you add them.
                  </p>
                ) : (
                  <>
                    <Mentions list={exact} onOpen={open} />
                    {broad.length > 0 && (
                      <details className="guide-broad" open={exact.length === 0}>
                        <summary>On the whole chapter or more ({broad.length})</summary>
                        <Mentions list={broad} onOpen={open} />
                      </details>
                    )}
                  </>
                )}
              </section>
              <Related list={guide.cross_references} onOpen={open} />
              {others.length > 0 && (
                <section aria-labelledby="guide-bibles">
                  <h4 id="guide-bibles">In other Bibles</h4>
                  <ul className="guide-bibles">
                    {others.map((e) => (
                      <li key={e.edition_id} lang={e.language}>
                        <button
                          type="button"
                          className="link guide-abbr"
                          title={`Open ${e.title} here`}
                          onClick={() =>
                            open({
                              editionId: e.edition_id,
                              sectionId: e.section_id,
                              passageId: e.passages[0]?.id ?? null,
                            })
                          }
                        >
                          {e.abbreviation ?? e.title}
                        </button>{' '}
                        {e.passages.map((p) => p.text).join(' ')}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** How many related passages show before "More". */
const RELATED_SHOWN = 8;

/**
 * Related passages (cross-references), strongest first. The reference moves
 * the guide there, so a thread can be followed; the text opens it in the reader.
 */
function Related({
  list,
  onOpen,
}: {
  list: GuideCrossReference[];
  onOpen: (t: Parameters<typeof openInReader>[0]) => void;
}) {
  const [all, setAll] = useState(false);
  if (list.length === 0) return null;
  const shown = all ? list : list.slice(0, RELATED_SHOWN);
  return (
    <section aria-labelledby="guide-related">
      <h4 id="guide-related">Related passages</h4>
      <ul className="guide-related">
        {shown.map((x) => (
          <li key={`${x.ref}:${x.label}`}>
            <button
              type="button"
              className="link guide-related-ref"
              title={`Passage guide for ${x.label}`}
              onClick={() => openGuide(x.ref)}
            >
              {x.label}
            </button>
            {x.text &&
              (x.edition_id ? (
                <button
                  type="button"
                  className="guide-related-text"
                  title="Read it here"
                  onClick={() =>
                    onOpen({
                      editionId: x.edition_id as string,
                      sectionId: x.section_id,
                      passageId: x.passage_id,
                    })
                  }
                >
                  {x.text}
                </button>
              ) : (
                <span className="guide-related-text">{x.text}</span>
              ))}
          </li>
        ))}
      </ul>
      {list.length > RELATED_SHOWN && (
        <button type="button" className="link small" onClick={() => setAll(!all)}>
          {all ? 'Fewer' : `${list.length - RELATED_SHOWN} more`}
        </button>
      )}
      <p className="guide-credit muted small">Cross references from OpenBible.info, CC BY.</p>
    </section>
  );
}

/** Paragraphs that cite the passage, grouped by work. */
function Mentions({
  list,
  onOpen,
}: {
  list: GuideMention[];
  onOpen: (t: Parameters<typeof openInReader>[0]) => void;
}) {
  const works = useMemo(() => {
    const g = new Map<string, GuideMention[]>();
    for (const m of list) g.set(m.edition_id, [...(g.get(m.edition_id) ?? []), m]);
    return [...g.values()];
  }, [list]);
  return (
    <>
      {works.map((items) => {
        const w = items[0] as GuideMention;
        return (
          <div key={w.edition_id} className="guide-work">
            <p className="guide-work-title">
              {w.work_title}
              {w.author && <span className="muted"> · {w.author}</span>}
            </p>
            <ul>
              {items.map((m) => (
                <li key={m.passage_id}>
                  <button
                    type="button"
                    className="guide-mention"
                    onClick={() =>
                      onOpen({
                        editionId: m.edition_id,
                        sectionId: m.section_id,
                        passageId: m.passage_id,
                      })
                    }
                  >
                    <span className="guide-where">
                      {[m.section_label, m.section_title].filter(Boolean).join(' · ')}
                    </span>
                    <span className="guide-excerpt">{excerpt(m.text, m.span_start)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}

/** Your highlights and bookmarks on the passage, in any Bible, and the writing that cites it. */
function YourNotes({ guide, onOpenMark }: { guide: Guide; onOpenMark: (m: Mark) => void }) {
  const { store } = useSession();
  const ids = useMemo(
    () => new Set(guide.editions.flatMap((e) => e.passages.map((p) => p.id))),
    [guide],
  );
  const found = useStoreQuery(async () => {
    const marks = (await store.study.marks()).filter((m) => ids.has(m.start_passage_id));
    const cites = (await store.study.citations()).filter(
      (c) => !c.deleted_at && c.start_passage_id && ids.has(c.start_passage_id),
    );
    const used = await store.citedIn(cites.map((c) => c.id));
    const docs = new Map<string, string>();
    for (const c of cites) for (const d of used.get(c.id) ?? []) docs.set(d.id, d.title);
    return { marks, docs: [...docs] };
  }, [ids]);
  if (!found || (found.marks.length === 0 && found.docs.length === 0)) return null;
  return (
    <section aria-labelledby="guide-yours">
      <h4 id="guide-yours">Yours</h4>
      <ul className="guide-yours">
        {found.marks.map((m) => (
          <li key={m.id}>
            <button type="button" className="link" onClick={() => onOpenMark(m)}>
              {m.kind === 'bookmark' ? (m.title ?? 'Bookmark') : `“${m.exact}”`}
            </button>
            {m.color && (
              <span className="swatch small" style={{ background: m.color }} aria-hidden="true" />
            )}
            {m.comment && <span className="muted"> {m.comment}</span>}
          </li>
        ))}
        {found.docs.map(([id, title]) => (
          <li key={id}>
            Cited in{' '}
            <button
              type="button"
              className="link"
              onClick={() => openDocument({ documentId: id, blockId: '' })}
            >
              {title || 'Untitled'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
