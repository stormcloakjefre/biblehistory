/**
 * Strong's Hebrew and Greek dictionaries, from Open Scriptures' JSON edition
 * (CC BY-SA; Strong's own text of 1890 and 1894 is public domain). Each file
 * is a script assigning one object, keyed by Strong's number:
 *
 *   var strongsHebrewDictionary = {"H1":{"lemma":"אָב","xlit":"ʼâb","pron":"awb",
 *     "derivation":"…","strongs_def":"father, …","kjv_def":"chief, …"}, …};
 *
 * The rights statement is the file's own header comment, which is kept as
 * the terms snapshot. Lexicon entries anchor nothing a user makes, so a
 * changed file simply replaces the old entries.
 */
import { strToU8 } from 'fflate';
import type pg from 'pg';
import { get } from './fetch.ts';
import { store } from './storage.ts';

const RAW = 'https://raw.githubusercontent.com/openscriptures/strongs/master';

export const LEXICONS = [
  {
    key: 'strongs-hebrew',
    title: "Strong's Hebrew Dictionary (Open Scriptures)",
    sourceUrl: `${RAW}/hebrew/strongs-hebrew-dictionary.js`,
  },
  {
    key: 'strongs-greek',
    title: "Strong's Greek Dictionary (Open Scriptures)",
    sourceUrl: `${RAW}/greek/strongs-greek-dictionary.js`,
  },
] as const;

const RIGHTS = {
  licenseName: 'CC BY-SA',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
  basis:
    'The file\'s header: "Copyright, Open Scriptures. CC-BY-SA. Derived from XML." Strong\'s dictionaries (1890, 1894) are public domain',
  attribution: "Strong's dictionaries from Open Scriptures (openscriptures.org), CC BY-SA.",
};

export interface LexiconEntry {
  strong: string;
  lemma: string;
  transliteration: string | null;
  pronunciation: string | null;
  definition: string | null;
  kjvUsage: string | null;
  derivation: string | null;
}

const clean = (s: unknown) =>
  typeof s === 'string' && s.trim() ? s.replace(/\s+/g, ' ').trim() : null;

/** The entries in one dictionary file, and its header comment (its rights statement). */
export function parseStrongsDictionary(js: string): { entries: LexiconEntry[]; header: string } {
  const header = /^\s*\/\*[\s\S]*?\*\//.exec(js)?.[0] ?? '';
  const open = js.indexOf('{', header.length);
  const close = js.lastIndexOf('}');
  if (open < 0 || close < open) throw new Error('not a Strong’s dictionary file');
  const data = JSON.parse(js.slice(open, close + 1)) as Record<string, Record<string, unknown>>;
  const entries: LexiconEntry[] = [];
  const seen = new Set<string>();
  for (const [key, e] of Object.entries(data)) {
    const m = /^([HG])0*(\d{1,5})$/.exec(key);
    const lemma = clean(e.lemma);
    if (!m || !lemma || seen.has(`${m[1]}${m[2]}`)) continue;
    seen.add(`${m[1]}${m[2]}`);
    entries.push({
      strong: `${m[1]}${m[2]}`,
      lemma,
      transliteration: clean(e.xlit ?? e.translit),
      pronunciation: clean(e.pron),
      definition: clean(e.strongs_def),
      kjvUsage: clean(e.kjv_def),
      derivation: clean(e.derivation),
    });
  }
  entries.sort((a, b) => a.strong.localeCompare(b.strong, 'en', { numeric: true }));
  return { entries, header };
}

export type LexiconResult = { key: string } & (
  | { status: 'unchanged' }
  | { status: 'loaded'; entries: number }
);

/** Download (or read from `from`) and load both dictionaries, as the schema owner. */
export async function loadLexicons(
  client: pg.Client | pg.PoolClient,
  storageDir: string,
  from?: string,
): Promise<LexiconResult[]> {
  const results: LexiconResult[] = [];
  for (const lex of LEXICONS) {
    const bytes = await get(lex.sourceUrl, from);
    const original = await store(storageDir, bytes);
    const existing = (
      await client.query<{ sha256: Buffer }>('select sha256 from library.dataset where key = $1', [
        lex.key,
      ])
    ).rows[0];
    if (existing?.sha256.equals(original.sha256)) {
      results.push({ key: lex.key, status: 'unchanged' });
      continue;
    }
    const { entries, header } = parseStrongsDictionary(new TextDecoder().decode(bytes));
    if (entries.length === 0) throw new Error(`${lex.key}: the file holds no entries`);
    if (!/CC-BY-SA/i.test(header))
      throw new Error(`${lex.key}: the file's header no longer states CC-BY-SA; check its terms`);
    const terms = await store(storageDir, strToU8(header));

    await client.query('begin');
    try {
      await client.query('delete from library.dataset where key = $1', [lex.key]);
      await client.query(
        `insert into library.dataset (key, title, source_url, license_name, license_url, rights_basis,
           attribution_text, share_alike, sha256, storage_key, byte_size, terms_sha256, terms_storage_key)
         values ($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11,$12)`,
        [
          lex.key,
          lex.title,
          lex.sourceUrl,
          RIGHTS.licenseName,
          RIGHTS.licenseUrl,
          RIGHTS.basis,
          RIGHTS.attribution,
          original.sha256,
          original.storageKey,
          original.byteSize,
          terms.sha256,
          terms.storageKey,
        ],
      );
      for (let i = 0; i < entries.length; i += 2000) {
        const b = entries.slice(i, i + 2000);
        await client.query(
          `insert into library.lexicon_entry (strong, dataset, lemma, transliteration, pronunciation,
             definition, kjv_usage, derivation)
           select s, $1, l, t, p, d, k, v
             from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
               as x(s, l, t, p, d, k, v)
           on conflict (strong) do update set
             dataset = excluded.dataset, lemma = excluded.lemma,
             transliteration = excluded.transliteration, pronunciation = excluded.pronunciation,
             definition = excluded.definition, kjv_usage = excluded.kjv_usage,
             derivation = excluded.derivation`,
          [
            lex.key,
            b.map((e) => e.strong),
            b.map((e) => e.lemma),
            b.map((e) => e.transliteration),
            b.map((e) => e.pronunciation),
            b.map((e) => e.definition),
            b.map((e) => e.kjvUsage),
            b.map((e) => e.derivation),
          ],
        );
      }
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    }
    results.push({ key: lex.key, status: 'loaded', entries: entries.length });
  }
  return results;
}
