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
  /** The cover picture, when the source has one and it could be fetched. */
  cover?: { bytes: Uint8Array; filename: string; mediaType: string } | null;
}

/** A cover is a nicety: a missing or unreadable one leaves the drawn cover. */
export async function fetchCover(
  entry: CatalogueEntry,
  from?: string,
  url = entry.coverUrl,
): Promise<Fetched['cover']> {
  if (!url) return null;
  try {
    // In a folder of downloads, a cover is kept as cover-<name>: the Archive's
    // cover and its terms page would otherwise share a file name.
    const bytes = from
      ? new Uint8Array(await readFile(join(from, `cover-${basename(new URL(url).pathname)}`)))
      : await get(url);
    const mediaType = imageType(bytes);
    if (!mediaType || bytes.length > 5_000_000) return null;
    return { bytes, filename: basename(new URL(url).pathname), mediaType };
  } catch {
    return null;
  }
}

/** JPEG, PNG or WebP, by the file's first bytes; anything else is not a cover. */
function imageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

const USER_AGENT = 'research-library-importer/1.0';

export async function get(url: string, from?: string): Promise<Uint8Array> {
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
  const text = await fetchText(entry, from);
  const url =
    entry.format === 'gutenberg-html'
      ? gutenbergCover(strFromU8(text.original.bytes), entry.sourceUrl)
      : entry.coverUrl;
  return { ...text, cover: await fetchCover(entry, from, url) };
}

/**
 * The scanned cover a Project Gutenberg book carries in its own pages, if
 * any. (Gutenberg's separate cover file is a generated placeholder when a
 * book has none, so it is not used.)
 */
export function gutenbergCover(html: string, base: string): string | undefined {
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const src = /\bsrc="([^"]+)"/i.exec(tag)?.[1];
    if (src && /cover/i.test(`${src} ${/\balt="([^"]*)"/i.exec(tag)?.[1] ?? ''}`))
      return new URL(src, base).href;
  }
  return undefined;
}

async function fetchText(entry: CatalogueEntry, from?: string): Promise<Fetched> {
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
      chapter: entry.pdf.chapter ? new RegExp(entry.pdf.chapter) : undefined,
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
