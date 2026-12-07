/**
 * Every citation in your writing that needs attention (2.2): quotations
 * whose words no longer match the source, sources whose text has changed,
 * and citations not yet checked. Worked out on this device, so it also works
 * offline.
 */
import { quotationsInDoc } from '@rlw/core';
import { useMemo, useState } from 'react';
import { useSession, useStoreQuery } from '../session.ts';
import { canCheck, checks, quotationMatch, rank } from './checks.ts';
import { Runs, useFootnotes } from './citations.tsx';

interface Place {
  documentId: string;
  title: string;
  n: number;
  citationId: string;
  inText: string | null;
}

export function CitationReview({
  onOpen,
  onClose,
}: {
  onOpen: (documentId: string) => void;
  onClose: () => void;
}) {
  const { store } = useSession();
  const [show, setShow] = useState<'attention' | 'all'>('attention');
  const places = useStoreQuery(async () => {
    const out: Place[] = [];
    for (const d of await store.listDocuments()) {
      const found = quotationsInDoc(await store.bodyJson(d.id));
      found.forEach((q, i) => {
        out.push({
          documentId: d.id,
          title: d.title || 'Untitled',
          n: i + 1,
          citationId: q.citationId,
          inText: q.text,
        });
      });
    }
    return out;
  }, []);
  const notes = useFootnotes((places ?? []).map((p) => p.citationId));

  const rows = useMemo(() => {
    if (!places || !notes) return null;
    return places
      .flatMap((p) => {
        const f = notes.get(p.citationId);
        if (!f) return [];
        const match = quotationMatch(f.citation, p.inText);
        const list = checks(f.citation, match);
        return [{ p, f, match, list, rank: rank(list) }];
      })
      .sort((a, b) => a.rank - b.rank);
  }, [places, notes]);

  const shown = rows?.filter((r) => show === 'all' || r.rank < 2) ?? [];
  const counts = rows
    ? {
        warn: rows.filter((r) => r.rank === 0).length,
        todo: rows.filter((r) => r.rank === 1).length,
        ok: rows.filter((r) => r.rank === 2).length,
      }
    : null;

  return (
    <section className="editor citation-review" aria-label="Check citations">
      <div className="editor-bar">
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
        <span className="spacer" />
      </div>
      <h2>Check citations</h2>
      <p className="muted">
        Compare each citation with its source, then mark it checked. If a source’s text changes
        later, or the quoted words in your writing are edited, it will show here again.
      </p>
      {counts && (
        <p role="status">
          {counts.warn} need attention · {counts.todo} not checked yet · {counts.ok} checked
        </p>
      )}
      <fieldset className="review-filter">
        <legend className="review-legend">Show</legend>
        <label>
          <input
            type="radio"
            name="show"
            checked={show === 'attention'}
            onChange={() => setShow('attention')}
          />{' '}
          Needing a check
        </label>
        <label>
          <input
            type="radio"
            name="show"
            checked={show === 'all'}
            onChange={() => setShow('all')}
          />{' '}
          All citations
        </label>
      </fieldset>
      {!rows ? (
        <p className="muted">Reading your documents…</p>
      ) : shown.length === 0 ? (
        <p className="muted">
          {rows.length ? 'Every citation has been checked.' : 'No citations in your writing yet.'}
        </p>
      ) : (
        <ul className="review-list">
          {shown.map(({ p, f, match, list }) => (
            <li key={`${p.documentId}:${p.n}`}>
              <div className="review-where">
                <button type="button" className="review-doc" onClick={() => onOpen(p.documentId)}>
                  {p.title}
                </button>
                , note {p.n}
              </div>
              <div className="review-note">
                <Runs runs={f.runs} />
              </div>
              {f.citation.kind === 'quotation' && p.inText && match !== 'exact' && (
                <blockquote className="review-quote">
                  <div>
                    <span className="muted">In your writing: </span>
                    {p.inText}
                  </div>
                  <div>
                    <span className="muted">Cited: </span>
                    {f.citation.quoted_text}
                  </div>
                </blockquote>
              )}
              <div className="note-actions">
                <span className="note-checks">
                  {list.map((x) => (
                    <span key={x.text} className={`cstate cstate-${x.tone}`}>
                      {x.text}
                    </span>
                  ))}
                </span>
                {f.citation.verification !== 'verified' && (
                  <button
                    type="button"
                    className="note-btn"
                    disabled={!canCheck(f.citation, match)}
                    onClick={() => void store.study.setChecked(f.citation.id, true)}
                  >
                    Mark checked
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
