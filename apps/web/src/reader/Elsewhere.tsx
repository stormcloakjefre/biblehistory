import { useEffect, useMemo, useState } from 'react';
import { type ExternalResource, fetchElsewhere } from '../api.ts';

const STATUS: Record<ExternalResource['rights_status'], string> = {
  in_copyright: 'In copyright: link only',
  unverified: 'Rights to check',
  public_domain_candidate: 'Likely public domain',
};

/**
 * Sources the library points to but does not hold. Only the link is kept:
 * the text stays with its publisher or archive.
 */
export function Elsewhere({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ExternalResource[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    fetchElsewhere().then(setList, () => setError(true));
  }, []);
  const groups = useMemo(() => {
    const g = new Map<string, ExternalResource[]>();
    for (const r of list ?? []) {
      const k = r.collection ?? 'Other';
      g.set(k, [...(g.get(k) ?? []), r]);
    }
    return [...g];
  }, [list]);

  return (
    <div className="reader-text elsewhere">
      <div className="search-head">
        <h2>Sources elsewhere</h2>
        <button type="button" className="quiet" onClick={onClose}>
          Back to reading
        </button>
      </div>
      <p className="muted">
        Authors and works the library links to but does not hold, because they are in copyright or
        their exact edition has not yet been confirmed as public domain. They open at their source.
      </p>
      {error && <p className="muted">The list could not be loaded.</p>}
      {list?.length === 0 && <p className="muted">No sources listed yet.</p>}
      {groups.map(([collection, items]) => (
        <section key={collection}>
          <h3>{collection}</h3>
          <ul className="elsewhere-list">
            {items.map((r) => (
              <li key={r.id}>
                <div className="elsewhere-head">
                  <strong>{r.author}</strong>
                  <span className={`badge badge-${r.rights_status}`}>
                    {STATUS[r.rights_status]}
                  </span>
                </div>
                {r.tradition && <div className="muted">{r.tradition}</div>}
                {r.works && <div>{r.works}</div>}
                {r.rights_note && <div className="muted small">{r.rights_note}</div>}
                {r.url && (
                  <a href={r.url} target="_blank" rel="noreferrer">
                    {r.provider ?? new URL(r.url).host} ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
