/**
 * Footnote text for the citations of a document, worked out on this device
 * from its own database, so it also works offline.
 */
import { formatCitation, type Run } from '@rlw/core';
import { useEffect, useState } from 'react';
import { type Edition, fetchEditions } from '../api.ts';
import type { Citation, Source } from '../local/study.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { citationParts } from './citationParts.ts';

export { citationParts };

const CACHE = 'rlw:editions';

/** Library editions: from the server, else as last seen on this device. */
export function useEditions(): Edition[] {
  const { store } = useSession();
  const [editions, setEditions] = useState<Edition[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(CACHE) ?? '[]') as Edition[];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    let alive = true;
    fetchEditions().then(
      (list) => {
        if (!alive) return;
        setEditions(list);
        localStorage.setItem(CACHE, JSON.stringify(list));
      },
      () =>
        void store.offline.editions().then((list) => {
          if (alive && list.length) setEditions((had) => (had.length ? had : list));
        }),
    );
    return () => {
      alive = false;
    };
  }, [store]);
  return editions;
}

export interface Footnote {
  citation: Citation;
  source: Source | null;
  edition: Edition | null;
  runs: Run[];
}

/** Footnotes by citation id, for the given ids. */
export function useFootnotes(ids: string[]): Map<string, Footnote> | undefined {
  const { store } = useSession();
  const editions = useEditions();
  const key = [...new Set(ids)].sort().join(',');
  const data = useStoreQuery(async () => {
    const unique = key ? key.split(',') : [];
    const citations = await store.study.citations(unique);
    const sources = await store.study.sourcesById(
      citations.flatMap((c) => (c.source_id ? [c.source_id] : [])),
    );
    return { citations, sources };
  }, [key]);
  if (!data) return undefined;
  const sources = new Map(data.sources.map((s) => [s.id, s]));
  const byEdition = new Map(editions.map((e) => [e.id, e]));
  const out = new Map<string, Footnote>();
  for (const c of data.citations) {
    const source = c.source_id ? (sources.get(c.source_id) ?? null) : null;
    const edition = c.edition_id ? (byEdition.get(c.edition_id) ?? null) : null;
    out.set(c.id, {
      citation: c,
      source,
      edition,
      runs: formatCitation(citationParts(c, source, edition)),
    });
  }
  return out;
}

export function Runs({ runs }: { runs: Run[] }) {
  return runs.map((r, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: runs are a fixed rendering of one footnote
    r.italic ? <em key={i}>{r.text}</em> : <span key={i}>{r.text}</span>,
  );
}
