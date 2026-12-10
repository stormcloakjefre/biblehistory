/**
 * Versification mapping: how a Bible that numbers verses differently from
 * the English (KJV) Bibles lines up with them. The Hebrew Bible (MT) counts
 * psalm titles as verse 1 and splits a few chapters elsewhere (Malachi 3–4,
 * Joel 2–3); the Septuagint also joins and splits psalms (LXX Psalm 9 is
 * English Psalms 9 and 10).
 *
 * The data is SIL's Paratext versification files (MIT licence), as kept in
 * libpalaso. Each file maps its own numbering onto the "original" (Hebrew and
 * Greek) numbering:
 *
 *   eng.vrs   PSA 3:0-8 = PSA 3:1-9       (English → original)
 *   lxx.vrs   PSA 9:22-39 = PSA 10:1-18   (Septuagint → original)
 *
 * So a Septuagint verse reaches English numbering through the original:
 * lxx → original → (eng reversed). The result is stored as a few hundred
 * shift rules ("these native verses are English verses, N further on"),
 * which library.kjv_ord() applies; every passage keeps both its own
 * numbering (canon_range) and the English one (kjv_range).
 */
import { bibleOrd, bookByUsfm } from '@rlw/core';
import type pg from 'pg';
import { get } from './fetch.ts';
import { store } from './storage.ts';

const BASE = 'https://raw.githubusercontent.com/sillsdev/libpalaso/master';
export const VERSIFICATION = {
  key: 'sil-versification',
  title: 'Versification mappings (SIL Paratext)',
  files: {
    eng: `${BASE}/SIL.Scripture/Resources/eng.vrs.txt`,
    lxx: `${BASE}/SIL.Scripture/Resources/lxx.vrs.txt`,
    org: `${BASE}/SIL.Scripture/Resources/org.vrs.txt`,
  },
  termsUrl: `${BASE}/LICENSE`,
  licenseName: 'MIT License',
  licenseUrl: 'https://opensource.org/license/mit',
  basis: 'SIL Global publishes the Paratext versification files under the MIT licence',
  attribution: 'Versification mappings from SIL Global (libpalaso), MIT licence.',
};

/** The schemes mapped, as library.edition.versification names them, and the file for each. */
const SCHEMES = { MT: 'org', LXX: 'lxx' } as const;

type VerseMap = Map<number, number>;

/** 'PSA 9:22-39' → the ordinals it covers, or null if the book is not one we know. */
function expand(ref: string): number[] | null {
  const m = /^([0-9A-Z]{3}) (\d+):(\d+)(?:-(\d+))?$/.exec(ref.trim());
  if (!m) return null;
  const book = bookByUsfm(m[1] as string);
  if (!book) return null;
  const chapter = Number(m[2]);
  const from = Number(m[3]);
  const to = m[4] ? Number(m[4]) : from;
  if (to < from || chapter > 999 || to > 999) return null;
  const out: number[] = [];
  for (let v = from; v <= to; v++) out.push(bibleOrd({ book: book.num, chapter, verse: v }));
  return out;
}

/**
 * The mapping lines of a .vrs file, verse by verse (left → right). Only
 * one-to-one runs are taken. Where a verse is mapped twice, the later line
 * wins: the files map a verse to its title (verse 0) and then to its text.
 * Commented lines (`#`, including Paratext's `#!` notes) are skipped.
 */
export function parseVrs(text: string): VerseMap {
  const map: VerseMap = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#') || !line.includes('=')) continue;
    const [left, right] = line.split('=');
    const a = expand(left ?? '');
    const b = expand(right ?? '');
    if (!a || !b || a.length !== b.length) continue;
    a.forEach((ord, i) => {
      map.set(ord, b[i] as number);
    });
  }
  return map;
}

export interface ShiftRule {
  scheme: string;
  /** Native verses [from, to], inclusive. */
  from: number;
  to: number;
  /** The English ordinal of `from`; the rest follow one by one. */
  kjvStart: number;
}

/** Native → English for each scheme, as runs of verses that shift by the same amount. */
export function compileRules(files: { eng: string; lxx: string; org: string }): ShiftRule[] {
  const toOriginal = parseVrs(files.eng);
  const fromOriginal: VerseMap = new Map();
  for (const [eng, org] of toOriginal) if (!fromOriginal.has(org)) fromOriginal.set(org, eng);
  const english = (org: number) => fromOriginal.get(org) ?? org;

  const rules: ShiftRule[] = [];
  for (const [scheme, file] of Object.entries(SCHEMES)) {
    const native = parseVrs(files[file]);
    // Every verse whose English number differs: those the scheme maps, and
    // those English numbers differently even where the scheme keeps the original.
    const verses = new Set<number>([...native.keys(), ...fromOriginal.keys()]);
    const shifted: [number, number][] = [];
    for (const v of verses) {
      // A verse the scheme does not map is numbered as in the original.
      const kjv = english(native.get(v) ?? v);
      if (kjv !== v) shifted.push([v, kjv]);
    }
    shifted.sort((a, b) => a[0] - b[0]);
    for (const [v, kjv] of shifted) {
      const last = rules.at(-1);
      if (
        last &&
        last.scheme === scheme &&
        last.to === v - 1 &&
        last.kjvStart + (v - last.from) === kjv
      )
        last.to = v;
      else rules.push({ scheme, from: v, to: v, kjvStart: kjv });
    }
  }
  return rules;
}

/** Apply the rules in TypeScript (the same as library.kjv_ord), for tests and tools. */
export function kjvOrd(rules: ShiftRule[], scheme: string, ord: number): number {
  const r = rules.find((x) => x.scheme === scheme && ord >= x.from && ord <= x.to);
  return r ? r.kjvStart + (ord - r.from) : ord;
}

export type VersificationResult =
  | { status: 'unchanged' }
  | { status: 'loaded'; rules: number; passages: number };

/** Download (or read from `from`) and load the mappings, then renumber the affected passages. */
export async function loadVersification(
  client: pg.Client | pg.PoolClient,
  storageDir: string,
  from?: string,
): Promise<VersificationResult> {
  const c = VERSIFICATION;
  const dec = new TextDecoder();
  const raw = {
    eng: await get(c.files.eng, from),
    lxx: await get(c.files.lxx, from),
    org: await get(c.files.org, from),
  };
  // The three files are kept together, as one original.
  const joined = new TextEncoder().encode(
    Object.entries(raw)
      .map(([k, b]) => `### ${k}.vrs\n${dec.decode(b)}`)
      .join('\n'),
  );
  const original = await store(storageDir, joined);
  const existing = (
    await client.query<{ sha256: Buffer }>('select sha256 from library.dataset where key = $1', [
      c.key,
    ])
  ).rows[0];
  if (existing?.sha256.equals(original.sha256)) return { status: 'unchanged' };

  const terms = await get(c.termsUrl, from);
  if (!/MIT License/i.test(dec.decode(terms)))
    throw new Error(`${c.key}: the licence file no longer reads as the MIT licence; check it`);
  const termsStored = await store(storageDir, terms);
  const rules = compileRules({
    eng: dec.decode(raw.eng),
    lxx: dec.decode(raw.lxx),
    org: dec.decode(raw.org),
  });
  if (rules.length < 50) throw new Error(`${c.key}: only ${rules.length} rules; check the files`);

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
        c.files.lxx,
        c.licenseName,
        c.licenseUrl,
        c.basis,
        c.attribution,
        original.sha256,
        original.storageKey,
        original.byteSize,
        termsStored.sha256,
        termsStored.storageKey,
      ],
    );
    await client.query(
      `insert into library.versification_rule (dataset, scheme, native, kjv_start)
       select $1, s, int4range(f, t, '[]'), k
         from unnest($2::text[], $3::int[], $4::int[], $5::int[]) as r(s, f, t, k)`,
      [
        c.key,
        rules.map((r) => r.scheme),
        rules.map((r) => r.from),
        rules.map((r) => r.to),
        rules.map((r) => r.kjvStart),
      ],
    );
    const renumbered = await client.query('select library.renumber_passages() as n');
    await client.query('commit');
    return {
      status: 'loaded',
      rules: rules.length,
      passages: Number(renumbered.rows[0]?.n ?? 0),
    };
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}
