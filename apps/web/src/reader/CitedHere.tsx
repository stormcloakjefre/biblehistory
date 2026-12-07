/**
 * "Cited in your writing" under a section of the reader (2.4): the passages
 * here that your documents cite, and which documents, read from their
 * bodies. A citation that no document holds any more is not listed.
 */
import { useSession, useStoreQuery } from '../session.ts';
import { openDocument } from '../writing/docLinks.ts';

export function CitedHere({ editionId, sectionId }: { editionId: string; sectionId: string }) {
  const { store } = useSession();
  const rows = useStoreQuery(async () => {
    const cites = await store.study.citationsInSection(editionId, sectionId);
    const docs = await store.citedIn(cites.map((c) => c.id));
    // One line per passage (several citations of one verse share it).
    const byPassage = new Map<string, { label: string; docs: Map<string, string> }>();
    for (const c of cites) {
      const used = docs.get(c.id);
      if (!used?.length) continue;
      const key = c.label ?? c.id;
      const entry = byPassage.get(key) ?? { label: c.label ?? 'A passage', docs: new Map() };
      for (const d of used) entry.docs.set(d.id, d.title);
      byPassage.set(key, entry);
    }
    return [...byPassage.values()];
  }, [editionId, sectionId]);
  if (!rows?.length) return null;
  return (
    <aside className="cited-here" aria-label="Cited in your writing">
      <h3>Cited in your writing</h3>
      <ul>
        {rows.map((r) => (
          <li key={r.label}>
            <span className="cited-ref">{r.label}</span>{' '}
            {[...r.docs].map(([id, title], i) => (
              <span key={id}>
                {i > 0 && ', '}
                <button
                  type="button"
                  className="link"
                  onClick={() => openDocument({ documentId: id, blockId: '' })}
                >
                  {title || 'Untitled'}
                </button>
              </span>
            ))}
          </li>
        ))}
      </ul>
    </aside>
  );
}
