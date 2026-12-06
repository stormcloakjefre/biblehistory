import { useEffect, useMemo, useState } from 'react';
import {
  type Edition,
  fetchEditions,
  fetchPassages,
  fetchSections,
  NetworkError,
  type Passage,
  type Section,
} from '../api.ts';
import { PassageText } from './PassageText.tsx';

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
  const name = (s: Section) => s.label ?? s.title ?? s.kind;
  const own = (s: Section) =>
    s.label &&
    s.title &&
    s.kind !== 'chapter' &&
    s.label.replace(/\.$/, '') !== s.title.replace(/\.$/, '')
      ? `${s.label}: ${s.title}`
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

  useEffect(() => {
    fetchEditions().then(setEditions, (e) => setError(errorText(e)));
  }, []);

  const edition = editions?.find((e) => e.id === place.edition) ?? editions?.[0];

  useEffect(() => {
    if (!edition) return;
    setSections(undefined);
    fetchSections(edition.id).then(setSections, (e) => setError(errorText(e)));
  }, [edition]);

  const readable = useMemo(() => sections?.filter((s) => s.has_text) ?? [], [sections]);
  const names = useMemo(() => sectionNames(sections ?? []), [sections]);
  const sectionId =
    edition && readable.find((s) => s.id === place.section?.[edition.id])
      ? place.section?.[edition.id]
      : readable[0]?.id;
  const at = readable.findIndex((s) => s.id === sectionId);

  useEffect(() => {
    if (!edition || !sectionId) return;
    setContent(undefined);
    setError(null);
    fetchPassages(edition.id, sectionId).then(setContent, (e) => setError(errorText(e)));
  }, [edition, sectionId]);

  const go = (next: Place) => {
    const merged = { ...place, ...next, section: { ...place.section, ...next.section } };
    setPlace(merged);
    localStorage.setItem(PLACE, JSON.stringify(merged));
    document.querySelector('.reader-text')?.scrollTo({ top: 0 });
  };
  const goSection = (id: string | undefined) =>
    edition && id && go({ section: { [edition.id]: id } });

  return (
    <section className="pane reader" aria-label="Source reader">
      <div className="reader-bar">
        <select
          aria-label="Edition"
          value={edition?.id ?? ''}
          onChange={(e) => go({ edition: e.target.value })}
        >
          {editions?.map((e) => (
            <option key={e.id} value={e.id}>
              {e.abbreviation ? `${e.abbreviation} — ` : ''}
              {e.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="quiet"
          aria-label="Previous section"
          disabled={at <= 0}
          onClick={() => goSection(readable[at - 1]?.id)}
        >
          ‹
        </button>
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
        <button
          type="button"
          className="quiet"
          aria-label="Next section"
          disabled={at < 0 || at >= readable.length - 1}
          onClick={() => goSection(readable[at + 1]?.id)}
        >
          ›
        </button>
      </div>

      <div className="reader-text" lang={edition?.language}>
        {error && <p className="muted">{error}</p>}
        {editions?.length === 0 && (
          <p className="muted">
            The library is empty. Import texts with the importer (see docs/operations.md).
          </p>
        )}
        {content && edition && <Passages {...content} />}
        {edition && <Credit edition={edition} />}
      </div>
    </section>
  );
}

/** Verses run on within a paragraph; a break at a verse's start begins a new one. */
function Passages({
  passages,
  pages,
}: {
  passages: Passage[];
  pages: Record<string, string | null>;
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
              className={`reader-heading h-${b.heading.markup.find((m) => m.type === 'heading')?.attrs?.style ?? 'h'}`}
            >
              <PassageText text={b.heading.text} markup={b.heading.markup} pageLabel={pageLabel} />
            </h3>
          );
        }
        return (
          <p key={b.key} className={b.poetry ? 'reader-p poetry' : 'reader-p'}>
            {b.verses.map((v) => (
              <span key={v.id} className="passage" data-key={v.passage_key}>
                {v.kind === 'verse' && (
                  <sup className="verse-num">{v.passage_key.split('.').at(-1)}</sup>
                )}
                {startsPage.has(v.id) && v.page_start !== null && (
                  <span className="page-mark">{pageLabel(v.page_start)}</span>
                )}
                <PassageText
                  text={v.text}
                  markup={v.markup}
                  pageBreaks={v.page_breaks}
                  pageLabel={pageLabel}
                />{' '}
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
