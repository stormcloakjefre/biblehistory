/**
 * Project-aware suggestions (4.4): passages in the library related to what
 * this document is about and its latest words, that the project does not
 * cite yet. Found by the local search model: free, and nothing leaves the
 * server. Opening one shows it in the reader, to read before citing it.
 */
import { useEffect, useState } from 'react';
import { fetchSuggestions, type Suggestion } from '../api.ts';
import { openInReader } from '../reader/navigate.ts';

const REASONS: Record<string, string> = {
  too_short: 'Write a little more first: suggestions follow what the document says.',
  semantic_search_off: 'Suggestions need semantic search, which is off on this server.',
};

export function Suggestions({ docId, onClose }: { docId: string; onClose: () => void }) {
  const [state, setState] = useState<{ list: Suggestion[]; reason?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    void again;
    setState(null);
    setError(null);
    fetchSuggestions(docId)
      .then((r) => setState({ list: r.suggestions, reason: r.reason }))
      .catch(() => setError('Suggestions need a connection to the server.'));
  }, [docId, again]);
  const where = (s: Suggestion) =>
    [s.author, s.abbreviation ?? s.edition_title, s.passage_key || s.section_label]
      .filter(Boolean)
      .join(' · ');
  return (
    <section className="suggestions" aria-label="Sources to consider">
      <div className="search-head">
        <strong>Sources to consider</strong>
        <span>
          <button type="button" className="quiet" onClick={() => setAgain((n) => n + 1)}>
            Refresh
          </button>
          <button type="button" className="quiet" onClick={onClose}>
            Close
          </button>
        </span>
      </div>
      {error && <p className="muted">{error}</p>}
      {!state && !error && <p className="muted">Looking through the library…</p>}
      {state?.reason && <p className="muted">{REASONS[state.reason] ?? ''}</p>}
      {state && !state.reason && state.list.length === 0 && (
        <p className="muted">Nothing new found for this document.</p>
      )}
      {state && state.list.length > 0 && (
        <ol className="hits">
          {state.list.map((s) => (
            <li key={s.passage_id}>
              <button
                type="button"
                className="hit"
                onClick={() =>
                  openInReader({
                    editionId: s.edition_id,
                    sectionId: s.section_id,
                    passageId: s.passage_id,
                  })
                }
              >
                <span className="hit-where">{where(s)}</span>
                <span className="hit-text">{s.snippet}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
