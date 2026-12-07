/** Download (or read from a local folder) a catalogue entry and parse it. */
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import type { CatalogueEntry } from './catalogue.ts';
import { parseGutenbergHtml } from './gutenberg.ts';
import type { ImportedEdition } from './model.ts';
import { parseThml } from './thml.ts';
import { parsePdf } from './upload.ts';
import { parseUsfmEdition } from './usfm.ts';

export interface Fetched {
  original: { bytes: Uint8Array; filename: string; mediaType: string };
  terms: { bytes: Uint8Array; filename: string; mediaType: string };
  edition: ImportedEdition;
}

const USER_AGENT = 'research-library-importer/1.0';

async function get(url: string, from?: string): Promise<Uint8Array> {
  if (from) return new Uint8Array(await readFile(join(from, basename(new URL(url).pathname))));
  // Some hosts (Gutenberg in particular) answer 5xx now and then: retry those.
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
    if (res.status < 500 || attempt === 4) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

/** `from`: a folder already holding the downloaded files (same file names as the URLs). */
export async function fetchEntry(entry: CatalogueEntry, from?: string): Promise<Fetched> {
  const bytes = await get(entry.sourceUrl, from);
  const filename = basename(new URL(entry.sourceUrl).pathname);
  if (entry.format === 'usfm-zip') {
    const files = unzipSync(bytes);
    const termsName = 'inZip' in entry.terms ? entry.terms.inZip : '';
    const termsPath = Object.keys(files).find((n) => basename(n) === termsName);
    if (!termsPath) throw new Error(`${entry.key}: terms file ${termsName} missing from the zip`);
    const usfm = Object.entries(files)
      .filter(([n]) => /\.(usfm|sfm)$/i.test(n))
      .map(([name, data]) => ({ name: basename(name), content: strFromU8(data) }));
    return {
      original: { bytes, filename, mediaType: 'application/zip' },
      terms: { bytes: files[termsPath] as Uint8Array, filename: termsName, mediaType: 'text/html' },
      edition: parseUsfmEdition(usfm),
    };
  }
  if (!('url' in entry.terms))
    throw new Error(`${entry.key}: ${entry.format} sources need a terms URL`);
  const terms = await get(entry.terms.url, from);
  const termsFile = {
    bytes: terms,
    filename: basename(new URL(entry.terms.url).pathname),
    mediaType: 'text/html',
  };
  if (entry.format === 'archive-pdf') {
    if (!entry.pdf) throw new Error(`${entry.key}: archive-pdf sources need pdf settings`);
    const {
      title: _t,
      author: _a,
      ...edition
    } = await parsePdf(bytes, {
      ...entry.pdf,
      chapter: new RegExp(entry.pdf.chapter),
    });
    return {
      original: { bytes, filename, mediaType: 'application/pdf' },
      terms: termsFile,
      edition,
    };
  }
  const html = entry.format === 'gutenberg-html';
  return {
    original: { bytes, filename, mediaType: html ? 'text/html' : 'application/xml' },
    terms: termsFile,
    edition: html ? parseGutenbergHtml(strFromU8(bytes)) : parseThml(strFromU8(bytes)),
  };
}
