/**
 * Word study: the Hebrew or Greek word behind a word in a Bible marked with
 * Strong's numbers. Its form, transliteration and meaning (Strong's
 * dictionaries), how the Bible being read renders it, and every verse that
 * uses it there.
 */
import { type ReactNode, useEffect, useState } from 'react';
import { ApiError, NetworkError, type WordStudy as Study } from '../api.ts';
import { PanelHeader } from '../PanelHeader.tsx';
import { openInReader } from './navigate.ts';
import { openWord } from './panels.ts';
import type { LibrarySource } from './source.ts';

/** How many verses show before "More". */
const SHOWN = 40;

/** Strong's numbers in a derivation ('from G1537 (ἐκ) and G5055') become links to their own study. */
function linkNumbers(text: string): ReactNode[] {
  return text.split(/\b([HG]\d{1,5})\b/).map((part, i) =>
    i % 2 === 1 ? (
      <button
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one fixed string
        key={i}
        type="button"
        className="link"
        onClick={() => openWord(part.replace(/^([HG])0+/, '$1'))}
      >
        {part}
      </button>
    ) : (
      part
    ),
  );
}

/** A verse with the studied word marked. Offsets are code points. */
function Marked({ text, spans }: { text: string; spans: [number, number][] }) {
  const chars = Array.from(text);
  const out: ReactNode[] = [];
  let at = 0;
  for (const [s, e] of spans) {
    if (s < at) continue;
    out.push(chars.slice(at, s).join(''));
    out.push(<mark key={s}>{chars.slice(s, e).join('')}</mark>);
    at = e;
  }
  out.push(chars.slice(at).join(''));
  return <>{out}</>;
}

export function WordStudy({
  source,
  strong,
  editionId,
  onClose,
}: {
  source: LibrarySource;
  strong: string | null;
  /** The Bible being read: its uses are listed, if it marks this word. */
  editionId: string | undefined;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [state, setState] = useState<{ key: string; study?: Study; error?: string }>();
  const [all, setAll] = useState(false);
  const from = chosen ?? editionId ?? null;
  const key = `${strong}:${from}`;

  useEffect(() => {
    if (!strong) return;
    let alive = true;
    setAll(false);
    source.word(strong, from).then(
      (study) => alive && setState({ key, study }),
      (e) =>
        alive &&
        setState({
          key,
          error:
            e instanceof NetworkError
              ? 'Word study needs a connection to the library, or the study helps downloaded (Downloads).'
              : e instanceof ApiError && e.status === 404
                ? `Nothing in the library has ${strong} yet.`
                : 'The word study could not be loaded.',
        }),
    );
    return () => {
      alive = false;
    };
  }, [source, strong, from, key]);

  // A new word starts from the Bible being read again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on a new word only
  useEffect(() => setChosen(null), [strong]);

  const study = state?.key === key ? state.study : undefined;
  const error = state?.key === key ? state.error : undefined;
  const entry = study?.entry;
  const hebrew = strong?.startsWith('H');
  const verses = study ? (all ? study.occurrences : study.occurrences.slice(0, SHOWN)) : [];

  return (
    <div className="reader-text guide word-study">
      <PanelHeader title="Word study" onClose={onClose} />
      {!strong ? (
        <p className="muted">
          Select a word in a Bible that marks the Hebrew and Greek behind it (such as the KJV), then
          choose Word.
        </p>
      ) : (
        <>
          {error && <p className="muted">{error}</p>}
          {!study && !error && <p className="muted small">Loading…</p>}
          {study?.offline && (
            <p className="muted small">Offline: uses in the Bibles downloaded to this device.</p>
          )}
          {study && (
            <>
              <header className="word-head">
                <p
                  className="word-lemma"
                  lang={hebrew ? 'hbo' : 'grc'}
                  dir={hebrew ? 'rtl' : 'ltr'}
                >
                  {entry?.lemma ?? strong}
                </p>
                <p className="word-sound">
                  {[entry?.transliteration, entry?.pronunciation && `(${entry.pronunciation})`]
                    .filter(Boolean)
                    .join(' ')}
                  <span className="word-number">
                    {hebrew ? 'Hebrew' : 'Greek'} · Strong’s {study.strong}
                  </span>
                </p>
              </header>
              {entry?.definition && <p className="word-def">{entry.definition}</p>}
              {entry?.derivation && (
                <p className="word-derivation small">{linkNumbers(entry.derivation)}</p>
              )}
              {!entry && (
                <p className="muted small">
                  The lexicon has no entry for {study.strong}; its uses are listed below.
                </p>
              )}
              {study.edition && (
                <section aria-labelledby="word-uses">
                  <h4 id="word-uses">In the {study.edition.abbreviation ?? study.edition.title}</h4>
                  {study.editions.length > 1 && (
                    <div className="word-editions">
                      {study.editions.map((e) => (
                        <button
                          key={e.edition_id}
                          type="button"
                          className="quiet"
                          aria-pressed={e.edition_id === study.edition?.edition_id}
                          onClick={() => setChosen(e.edition_id)}
                        >
                          {e.abbreviation ?? e.title}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="small">
                    Used {study.count === 1 ? 'once' : `${study.count} times`}
                    {study.occurrences.length !== study.count &&
                      ` in ${study.occurrences.length} verses`}
                    {study.renderings.length > 0 && ', as '}
                    {study.renderings.map((r, i) => (
                      <span key={r.text}>
                        {i > 0 && ', '}
                        <span className="word-rendering">{r.text}</span>
                        <span className="muted"> {r.count}</span>
                      </span>
                    ))}
                    .
                  </p>
                  <ul className="word-verses">
                    {verses.map((o) => (
                      <li key={o.passage_id}>
                        <button
                          type="button"
                          className="guide-mention"
                          onClick={() =>
                            study.edition &&
                            openInReader({
                              editionId: study.edition.edition_id,
                              sectionId: o.section_id,
                              passageId: o.passage_id,
                            })
                          }
                        >
                          <span className="guide-where">{o.label}</span>
                          <span className="guide-excerpt">
                            <Marked text={o.text} spans={o.spans} />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {study.occurrences.length > SHOWN && (
                    <button type="button" className="link small" onClick={() => setAll(!all)}>
                      {all ? 'Fewer' : `${study.occurrences.length - SHOWN} more verses`}
                    </button>
                  )}
                </section>
              )}
              {entry && <p className="guide-credit muted small">{entry.attribution}</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
