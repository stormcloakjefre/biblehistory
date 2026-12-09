/**
 * Cross-references from OpenBible.info: about 340,000 "this verse relates to
 * that passage" pairs, built on the Treasury of Scripture Knowledge and
 * weighted by readers' votes. A tab-separated file of OSIS references:
 *
 *   From Verse  To Verse                 Votes
 *   Gen.1.1     Prov.8.22-Prov.8.30      59
 *
 * Stored as canonical ordinals, so they apply to every Bible in the library.
 * They anchor nothing a user makes, so a changed file simply replaces the
 * old set.
 */
import { basename } from 'node:path';
import { bibleOrd, bookByOsis } from '@rlw/core';
import { strFromU8, unzipSync } from 'fflate';
import type pg from 'pg';
import { get } from './fetch.ts';
import { store } from './storage.ts';

export const CROSS_REFERENCES = {
  key: 'openbible-crossrefs',
  title: 'Cross references (OpenBible.info)',
  sourceUrl: 'https://a.openbible.info/data/cross-references.zip',
  termsUrl: 'https://www.openbible.info/labs/cross-references/',
  licenseName: 'Creative Commons Attribution (CC BY)',
  licenseUrl: 'https://www.openbible.info/labs/cross-references/',
  basis:
    'OpenBible.info offers the cross-reference data under a Creative Commons Attribution licence; the Treasury of Scripture Knowledge it draws on is public domain',
  attribution: 'Cross references from OpenBible.info, CC BY.',
};

export interface CrossReference {
  from: number;
  to: [number, number];
  votes: number;
}

/** One OSIS verse ('Gen.1.1') as an ordinal, or null. */
function verseOrd(osis: string, end = false): number | null {
  const [b, c, v] = osis.split('.');
  const book = b ? bookByOsis(b) : undefined;
  if (!book || !c || !/^\d{1,3}$/.test(c) || (v !== undefined && !/^\d{1,3}$/.test(v))) return null;
  return bibleOrd({ book: book.num, chapter: Number(c), verse: v ? Number(v) : end ? 999 : 0 });
}

/** The pairs in the file; lines that are not a pair of known references are skipped. */
export function parseCrossReferences(tsv: string): {
  refs: CrossReference[];
  skipped: number;
} {
  const refs: CrossReference[] = [];
  let skipped = 0;
  for (const line of tsv.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('From Verse') || line.startsWith('#')) continue;
    const [fromRef, toRef, votesText] = line.split('\t');
    const [a, b] = (toRef ?? '').split('-');
    const from = fromRef ? verseOrd(fromRef.trim()) : null;
    const start = a ? verseOrd(a.trim()) : null;
    const end = verseOrd((b ?? a ?? '').trim(), true);
    const votes = Number(votesText ?? 0);
    if (
      from === null ||
      start === null ||
      end === null ||
      end < start ||
      !Number.isInteger(votes)
    ) {
      skipped++;
      continue;
    }
    refs.push({ from, to: [start, end], votes });
  }
  return { refs, skipped };
}

export type CrossReferenceResult =
  | { status: 'unchanged' }
  | { status: 'loaded'; pairs: number; skipped: number };

/** Download (or read from `from`) and load the cross-references, as the schema owner. */
export async function loadCrossReferences(
  client: pg.Client | pg.PoolClient,
  storageDir: string,
  from?: string,
): Promise<CrossReferenceResult> {
  const c = CROSS_REFERENCES;
  const zip = await get(c.sourceUrl, from);
  const original = await store(storageDir, zip);
  const existing = (
    await client.query<{ sha256: Buffer }>('select sha256 from library.dataset where key = $1', [
      c.key,
    ])
  ).rows[0];
  if (existing?.sha256.equals(original.sha256)) return { status: 'unchanged' };

  const files = unzipSync(zip);
  const name = Object.keys(files).find((n) => /\.(txt|tsv)$/i.test(n));
  if (!name) throw new Error(`${c.key}: no cross-reference file in ${basename(c.sourceUrl)}`);
  const { refs, skipped } = parseCrossReferences(strFromU8(files[name] as Uint8Array));
  if (refs.length === 0) throw new Error(`${c.key}: the file holds no cross-references`);
  const terms = await store(storageDir, await get(c.termsUrl, from));

  await client.query('begin');
  try {
    await client.query('delete from library.dataset where key = $1', [c.key]);
    await client.query(
      `insert into library.dataset (key, title, source_url, license_name, license_url, rights_basis,
         attribution_text, sha256, storage_key, byte_size, terms_sha256, terms_storage_key)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        c.key,
        c.title,
        c.sourceUrl,
        c.licenseName,
        c.licenseUrl,
        c.basis,
        c.attribution,
        original.sha256,
        original.storageKey,
        original.byteSize,
        terms.sha256,
        terms.storageKey,
      ],
    );
    for (let i = 0; i < refs.length; i += 5000) {
      const batch = refs.slice(i, i + 5000);
      await client.query(
        `insert into library.cross_reference (dataset, from_ord, to_range, votes)
         select $1, f, int4range(s, e, '[]'), v
           from unnest($2::int[], $3::int[], $4::int[], $5::int[]) as t(f, s, e, v)
         on conflict do nothing`,
        [
          c.key,
          batch.map((r) => r.from),
          batch.map((r) => r.to[0]),
          batch.map((r) => r.to[1]),
          batch.map((r) => r.votes),
        ],
      );
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
  return { status: 'loaded', pairs: refs.length, skipped };
}
