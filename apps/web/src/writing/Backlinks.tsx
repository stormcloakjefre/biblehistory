/**
 * "Linked from…" under a document (2.4): the documents that link to it, read
 * from their bodies, so the list is always what the text says. A link to one
 * of this document's headings names the heading.
 */
import { blockText } from '@rlw/core';
import { useSession, useStoreQuery } from '../session.ts';
import { openDocument } from './docLinks.ts';

export function Backlinks({ docId }: { docId: string }) {
  const { store } = useSession();
  const rows = useStoreQuery(async () => {
    const links = await store.backlinks(docId);
    if (!links.some((l) => l.to_block)) return links.map((l) => ({ ...l, heading: '' }));
    const body = await store.bodyJson(docId);
    return links.map((l) => ({ ...l, heading: l.to_block ? blockText(body, l.to_block) : '' }));
  }, [docId]);
  if (!rows?.length) return null;
  // One line per linking document; its links to headings listed after it.
  const byDoc = new Map<string, { title: string; headings: { block: string; text: string }[] }>();
  for (const r of rows) {
    const entry = byDoc.get(r.id) ?? { title: r.title, headings: [] };
    if (r.to_block) entry.headings.push({ block: r.to_block, text: r.heading });
    byDoc.set(r.id, entry);
  }
  return (
    <section className="backlinks" aria-label="Linked from">
      <h3>Linked from</h3>
      <ul>
        {[...byDoc].map(([id, d]) => (
          <li key={id}>
            <button
              type="button"
              className="link"
              onClick={() => openDocument({ documentId: id, blockId: '' })}
            >
              {d.title || 'Untitled'}
            </button>
            {d.headings.length > 0 && (
              <span className="muted">
                {' '}
                → {d.headings.map((h) => h.text || 'a heading since removed').join(', ')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
