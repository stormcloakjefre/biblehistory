/**
 * Export v1 (milestone 1.6): everything of yours as one archive, made on this
 * device from its own database, so it works offline too.
 *
 *   README.md                       what is in the archive
 *   writing/…/*.md                  every note, sermon and document as Markdown,
 *                                   with its details as front matter; a series
 *                                   is a folder, its documents in series order
 *   highlights-and-bookmarks.md     every highlight and bookmark, by source
 *   SOURCES.md                      sources and licences: every text quoted in
 *                                   your highlights, with the credit and terms
 *                                   that come with quoting it
 *   sources.csl.json                the same sources as CSL-JSON, for Zotero and
 *                                   other reference managers
 *   library.jsonld                  everything as linked data: documents and
 *                                   series (schema.org), highlights and
 *                                   bookmarks as W3C Web Annotations
 *   prosemirror/<id>.json           each document exactly as the editor holds
 *                                   it (2.4), for importing it again losslessly
 *   manifest.json                   every file with its path; the editions
 *                                   your writing and marks use, with content
 *                                   hashes; each cited passage's hash (2.4)
 *
 * Downloaded files never contain whole texts from the library, only your own
 * writing and the passages you marked.
 */
import {
  blockText,
  formatCitation,
  type PMNode,
  proseMirrorToMarkdown,
  runsToMarkdown,
  sourceToCsl,
} from '@rlw/core';
import { strToU8, zipSync } from 'fflate';
import { type Edition, type EditionHash, fetchManifest } from '../api.ts';
import type { DocumentSummary, Store } from '../local/store.ts';
import type { Citation, Mark, Project, ProjectItem, Source } from '../local/study.ts';
import { citationParts } from '../writing/citationParts.ts';
import { buildOutline, flatten, type OutlineNode } from '../writing/outline.ts';

export interface ExportInput {
  documents: (DocumentSummary & { body: PMNode })[];
  projects: Project[];
  /** Every project's outline entries. */
  placements: ProjectItem[];
  marks: (Mark & { prefix: string; suffix: string })[];
  editions: Edition[];
  /** Citations in the writing, and the writer's sources outside the library (2.1). */
  citations?: Citation[];
  sources?: Source[];
  /** Content hashes of editions, from the server (absent when offline) (2.4). */
  editionHashes?: EditionHash[];
  /** sha256 (hex) of each cited library passage's words, by citation id. */
  passageHashes?: Map<string, string>;
  exportedAt: Date;
  account: string;
}

const KIND: Record<string, string> = {
  note: 'Note',
  sermon: 'Sermon',
  article: 'Article',
  essay: 'Essay',
  outline: 'Outline',
  other: 'Document',
  blog_post: 'Blog post',
  paper: 'Paper',
  chapter: 'Chapter',
  manuscript: 'Manuscript',
};

/** A file or folder name safe on Windows, macOS and iPadOS. */
export function safeName(s: string, fallback = 'Untitled'): string {
  const n = s
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .trim();
  return n || fallback;
}

const yaml = (v: string) => JSON.stringify(v);

/** The path of `to` relative to the folder of `from` (both archive paths). */
export function relativePath(from: string, to: string): string {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

/** The id most Markdown tools give a heading (GitHub, Obsidian, Pandoc's gfm). */
export const headingSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

function frontMatter(fields: Record<string, string | null | undefined>): string {
  const lines = Object.entries(fields)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${yaml(v as string)}`);
  return `---\n${lines.join('\n')}\n---\n\n`;
}

/** The footnote (Markdown) of each citation, by id. */
export function footnoteText(
  citations: Citation[],
  sources: Source[],
  editions: Edition[],
): (id: string) => string | null {
  const editionById = new Map(editions.map((e) => [e.id, e]));
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const citationById = new Map(citations.map((c) => [c.id, c]));
  return (id) => {
    const c = citationById.get(id);
    if (!c) return null;
    const source = c.source_id ? (sourceById.get(c.source_id) ?? null) : null;
    const edition = c.edition_id ? (editionById.get(c.edition_id) ?? null) : null;
    return runsToMarkdown(formatCitation(citationParts(c, source, edition)));
  };
}

/**
 * A project's manuscript as one Markdown file (2.3): its sections and
 * documents in outline order, each document under its title, with footnotes
 * numbered through the whole.
 */
export function compileProject(
  project: Project,
  entries: ProjectItem[],
  bodies: Map<string, { title: string; body: PMNode }>,
  footnote: (id: string) => string | null,
): string {
  const content: PMNode[] = [];
  const heading = (level: number, text: string): PMNode => ({
    type: 'heading',
    attrs: { level: Math.min(6, level) },
    content: text ? [{ type: 'text', text }] : [],
  });
  content.push(heading(1, project.title));
  if (project.description)
    content.push({ type: 'paragraph', content: [{ type: 'text', text: project.description }] });
  for (const node of flatten(buildOutline(entries.filter((e) => e.role === 'manuscript')))) {
    const e = node.entry;
    const level = node.depth + 2;
    if (e.document_id) {
      const d = bodies.get(e.document_id);
      if (!d) continue;
      content.push(heading(level, d.title || 'Untitled'));
      content.push(...(d.body.content ?? []));
    } else if (e.label) content.push(heading(level, e.label));
  }
  return proseMirrorToMarkdown({ type: 'doc', content }, { footnote });
}

/** Every file of the archive, by path. */
export function buildArchiveFiles(input: ExportInput): Map<string, string> {
  const files = new Map<string, string>();
  const used = new Set<string>();
  const unique = (path: string) => {
    let p = path;
    for (let n = 2; used.has(p.toLowerCase()); n++) p = path.replace(/(\.\w+)$/, ` (${n})$1`);
    used.add(p.toLowerCase());
    return p;
  };

  // Each document is written once, at its first place in a project's outline
  // (manuscript before research); sections of the outline become folders.
  const titleOf = new Map(input.documents.map((d) => [d.id, d.title || 'Untitled']));
  const docPlace = new Map<string, { project: Project; dir: string; n: string }>();
  const entriesOf = (projectId: string) =>
    input.placements.filter((pl) => pl.project_id === projectId);
  for (const p of input.projects) {
    const walk = (nodes: OutlineNode<ProjectItem>[], dir: string) => {
      nodes.forEach((node, i) => {
        const e = node.entry;
        const n = String(i + 1).padStart(2, '0');
        if (e.document_id && !docPlace.has(e.document_id))
          docPlace.set(e.document_id, { project: p, dir, n });
        if (node.children.length) {
          const name = e.label ?? (e.document_id ? titleOf.get(e.document_id) : null) ?? 'Section';
          walk(node.children, `${dir}/${n} ${safeName(name, 'Section')}`);
        }
      });
    };
    const root = `writing/${safeName(p.title, 'Project')}`;
    const entries = entriesOf(p.id);
    walk(buildOutline(entries.filter((e) => e.role === 'manuscript')), root);
    walk(buildOutline(entries.filter((e) => e.role !== 'manuscript')), `${root}/Research`);
  }

  const editionById = new Map(input.editions.map((e) => [e.id, e]));
  const footnote = footnoteText(input.citations ?? [], input.sources ?? [], input.editions);

  // ------------------------------------------------------------- writing
  // Every path first, so links between documents can point at each other's files.
  const docPaths = new Map<string, string>();
  for (const d of input.documents) {
    const place = docPlace.get(d.id);
    const title = d.title || 'Untitled';
    docPaths.set(
      d.id,
      unique(
        place ? `${place.dir}/${place.n} ${safeName(title)}.md` : `writing/${safeName(title)}.md`,
      ),
    );
  }
  const docById = new Map(input.documents.map((d) => [d.id, d]));
  for (const d of input.documents) {
    const place = docPlace.get(d.id);
    const project = place?.project;
    const title = d.title || 'Untitled';
    const n = place ? Number(place.n) : undefined;
    const path = docPaths.get(d.id) as string;
    const body = proseMirrorToMarkdown(d.body, {
      footnote,
      docTitle: (id) => (docById.has(id) ? titleOf.get(id) || 'Untitled' : null),
      docHref: (id, block) => {
        const to = docPaths.get(id);
        const target = docById.get(id);
        if (!to || !target) return null;
        const heading = block ? blockText(target.body, block) : '';
        return `${relativePath(path, to)}${heading ? `#${headingSlug(heading)}` : ''}`;
      },
    });
    files.set(
      `prosemirror/${d.id}.json`,
      `${JSON.stringify({ id: d.id, title, body: d.body }, null, 2)}\n`,
    );
    files.set(
      path,
      frontMatter({
        title,
        kind: KIND[d.kind] ?? d.kind,
        note_kind: d.note_kind,
        status: d.status,
        project: project?.title,
        position: n ? String(n) : null,
        created: d.created_at,
        updated: d.updated_at,
        id: d.id,
      }) +
        (d.title ? `# ${title.replace(/\n/g, ' ')}\n\n` : '') +
        body,
    );
  }

  // ---------------------------------------------------------- the sources
  const cited = [
    ...new Set([
      ...input.marks.map((m) => m.edition_id),
      ...(input.citations ?? []).flatMap((c) => (c.edition_id ? [c.edition_id] : [])),
    ]),
  ];
  const outside = (input.sources ?? []).filter(
    (s) => !(s as { deleted_at?: string | null }).deleted_at,
  );
  const sourceName = (id: string) => {
    const e = editionById.get(id);
    return e
      ? e.abbreviation
        ? `${e.title} (${e.abbreviation})`
        : e.title
      : 'A text no longer in your library';
  };

  // --------------------------------------------- highlights and bookmarks
  let marksMd = '# Highlights and bookmarks\n\n';
  if (input.marks.length === 0) marksMd += 'None yet.\n';
  for (const id of cited) {
    marksMd += `## ${sourceName(id)}\n\n`;
    const list = input.marks
      .filter((m) => m.edition_id === id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const m of list) {
      const what =
        m.kind === 'bookmark' ? 'Bookmark' : `Highlight${m.style_name ? ` (${m.style_name})` : ''}`;
      marksMd += `**${m.label || 'Passage'}**, ${what.toLowerCase()}${m.title ? `: ${m.title}` : ''}\n\n`;
      marksMd += `${m.exact
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')}\n\n`;
      if (m.comment) marksMd += `${m.comment}\n\n`;
      if (m.tags.length) marksMd += `Tags: ${m.tags.join(', ')}\n\n`;
      if (m.status !== 'ok')
        marksMd += `*The text has changed since this was marked; check it against the source.*\n\n`;
    }
  }
  files.set('highlights-and-bookmarks.md', marksMd);

  // ---------------------------------------------------- sources and licences
  let sources = `# Sources and licences\n\nThe texts your highlights, bookmarks and citations quote, and what quoting them requires.\n\n`;
  if (cited.length === 0 && outside.length === 0) sources += 'No sources quoted yet.\n';
  for (const id of cited) {
    const e = editionById.get(id);
    sources += `## ${sourceName(id)}\n\n`;
    if (!e) {
      sources += 'This text is no longer in your library, so its details are not known here.\n\n';
      continue;
    }
    if (e.author) sources += `Author: ${e.author}\n\n`;
    const status =
      e.license_status === 'public_domain'
        ? 'Public domain.'
        : e.license_status === 'open_license'
          ? `Open licence: ${e.license_name ?? ''}${e.license_url ? ` (${e.license_url})` : ''}.`
          : e.license_status === 'personal_copy'
            ? 'Your own copy, for private study. Before publishing quotations from it, check what copyright allows (short quotations with credit are usually fine).'
            : e.license_status === 'licensed'
              ? 'Used under the source’s terms (private to you). Check them before publishing quotations.'
              : 'Rights not stated.';
    sources += `Rights: ${status}\n\n`;
    if (e.attribution_text)
      sources += `Credit to print with any quotation: ${e.attribution_text}\n\n`;
    if (e.rights_note) sources += `${e.rights_note}\n\n`;
    if (e.text_locked) sources += 'Its licence forbids altering the text: quote it exactly.\n\n';
    if (e.source_url) sources += `Source: ${e.source_url}\n\n`;
  }
  if (outside.length) {
    sources +=
      '## Sources outside the library\n\nBooks, articles, pages and talks you cited from elsewhere, as you described them. Their rights were not checked here: before publishing, make sure your quotations are short and credited, or that you have permission.\n\n';
    for (const s of outside) {
      const line = runsToMarkdown(
        formatCitation({ kind: 'reference', target: { type: 'source', source: s } }),
      );
      sources += `- ${line}${s.note ? ` (${s.note})` : ''}\n`;
    }
    sources += '\n';
  }
  files.set('SOURCES.md', sources);

  // ------------------------------------------------------------ CSL-JSON
  const csl: Record<string, unknown>[] = cited.flatMap((id) => {
    const e = editionById.get(id);
    if (!e) return [];
    return [
      {
        id,
        type: e.work_kind === 'scripture' ? 'book' : 'book',
        title: e.title,
        ...(e.author ? { author: [{ literal: e.author }] } : {}),
        ...(e.language ? { language: e.language } : {}),
        ...(e.source_url ? { URL: e.source_url } : {}),
        ...(e.license_name || e.attribution_text
          ? { license: [e.license_name, e.attribution_text].filter(Boolean).join('. ') }
          : {}),
        ...(e.abbreviation ? { 'title-short': e.abbreviation } : {}),
      },
    ];
  });
  for (const s of outside) csl.push(sourceToCsl(s.id, s));
  files.set('sources.csl.json', `${JSON.stringify(csl, null, 2)}\n`);

  // ------------------------------------------------------------- JSON-LD
  const urn = (id: string) => `urn:uuid:${id}`;
  const graph: Record<string, unknown>[] = [];
  for (const p of input.projects)
    graph.push({
      '@id': urn(p.id),
      '@type': 'CreativeWorkSeries',
      name: p.title,
      ...(p.description ? { description: p.description } : {}),
      additionalType: p.kind,
      hasPart: flatten(buildOutline(entriesOf(p.id))).flatMap((node) =>
        node.entry.document_id ? [{ '@id': urn(node.entry.document_id) }] : [],
      ),
    });
  for (const d of input.documents) {
    const place = docPlace.get(d.id);
    graph.push({
      '@id': urn(d.id),
      '@type': d.kind === 'sermon' ? ['CreativeWork', 'Sermon'] : 'CreativeWork',
      name: d.title || 'Untitled',
      genre: KIND[d.kind] ?? d.kind,
      creativeWorkStatus: d.status,
      dateCreated: d.created_at,
      dateModified: d.updated_at,
      encodingFormat: 'text/markdown',
      contentUrl: docPaths.get(d.id),
      ...(place ? { isPartOf: { '@id': urn(place.project.id) } } : {}),
    });
  }
  for (const id of cited) {
    const e = editionById.get(id);
    graph.push({
      '@id': urn(id),
      '@type': 'Book',
      name: e?.title ?? sourceName(id),
      ...(e?.author ? { author: e.author } : {}),
      ...(e?.license_url ? { license: e.license_url } : {}),
      ...(e?.attribution_text ? { creditText: e.attribution_text } : {}),
    });
  }
  const annotations = input.marks.map((m) => ({
    '@id': urn(m.id),
    type: 'Annotation',
    motivation: m.kind === 'bookmark' ? 'bookmarking' : 'highlighting',
    created: m.created_at,
    modified: m.updated_at,
    ...(m.comment || m.tags.length || m.title
      ? {
          body: [
            ...(m.title ? [{ type: 'TextualBody', purpose: 'describing', value: m.title }] : []),
            ...(m.comment
              ? [{ type: 'TextualBody', purpose: 'commenting', value: m.comment }]
              : []),
            ...m.tags.map((tag) => ({ type: 'TextualBody', purpose: 'tagging', value: tag })),
          ],
        }
      : {}),
    target: {
      source: urn(m.edition_id),
      selector: {
        type: 'TextQuoteSelector',
        exact: m.exact,
        ...(m.prefix ? { prefix: m.prefix } : {}),
        ...(m.suffix ? { suffix: m.suffix } : {}),
      },
      ...(m.label ? { label: m.label } : {}),
    },
  }));
  files.set(
    'library.jsonld',
    `${JSON.stringify(
      {
        '@context': [
          'http://www.w3.org/ns/anno.jsonld',
          { '@vocab': 'https://schema.org/', label: 'http://www.w3.org/2000/01/rdf-schema#label' },
        ],
        '@graph': [...graph, ...annotations],
      },
      null,
      2,
    )}\n`,
  );

  // ------------------------------------------------------------ manifest
  const hashes = new Map((input.editionHashes ?? []).map((h) => [h.id, h]));
  const usedBy = new Map<string, string[]>();
  for (const d of input.documents)
    for (const id of citationIdsIn(d.body))
      usedBy.set(id, [...new Set([...(usedBy.get(id) ?? []), d.id])]);
  files.set(
    'manifest.json',
    `${JSON.stringify(
      {
        format: 'rlw-export',
        version: 2,
        exported_at: input.exportedAt.toISOString(),
        hash_method:
          'edition content_hash: sha256 over the sha256 of each passage text (UTF-8), in reading order; passage sha256: of the cited words (UTF-8)',
        documents: input.documents.map((d) => ({
          id: d.id,
          title: d.title || 'Untitled',
          markdown: docPaths.get(d.id),
          prosemirror: `prosemirror/${d.id}.json`,
          updated: d.updated_at,
        })),
        editions: cited.map((id) => {
          const e = editionById.get(id);
          const h = hashes.get(id);
          return {
            id,
            title: e?.title ?? null,
            abbreviation: e?.abbreviation ?? null,
            license_status: e?.license_status ?? null,
            content_hash: h?.content_hash ?? null,
            passages: h?.passages ?? null,
            package_version: h?.package_version ?? null,
          };
        }),
        citations: (input.citations ?? [])
          .filter((c) => usedBy.has(c.id))
          .map((c) => ({
            id: c.id,
            kind: c.kind,
            documents: usedBy.get(c.id),
            ...(c.source_id
              ? { source: c.source_id, locator: c.locator }
              : {
                  edition: c.edition_id,
                  label: c.label,
                  passage_hash: input.passageHashes?.get(c.id) ?? null,
                }),
            verification: c.verification,
            verified_at: c.verified_at,
          })),
      },
      null,
      2,
    )}\n`,
  );

  // -------------------------------------------------------------- README
  const date = input.exportedAt.toISOString().slice(0, 10);
  files.set(
    'README.md',
    `# Your library, exported ${date}\n\n` +
      `Account: ${input.account}\n\n` +
      `- \`writing/\`: ${input.documents.length} notes, sermons and documents as Markdown (each with its details at the top). A series is a folder, numbered in series order.\n` +
      `- \`highlights-and-bookmarks.md\`: ${input.marks.length} highlights and bookmarks, by source, with the passages you marked.\n` +
      `- \`SOURCES.md\`: sources and licences, with the credit each source asks for when you quote it.\n` +
      `- \`sources.csl.json\`: the sources for a reference manager (Zotero, Mendeley, …).\n` +
      `- \`library.jsonld\`: everything as linked data (schema.org; highlights as W3C Web Annotations).\n` +
      `- \`prosemirror/\`: each document exactly as the editor holds it (JSON), so nothing is lost in conversion.\n` +
      `- \`manifest.json\`: every document's files, and a content hash of each library edition and cited passage, so you can check later that a quotation still matches its source.${input.editionHashes ? '' : ' (Exported offline: edition hashes were not available.)'}\n\n` +
      'Markdown opens in any text editor, and in apps such as Obsidian, Typora or Word (via Pandoc).\n',
  );
  return files;
}

/** The citation ids a document body holds. */
function citationIdsIn(n: PMNode): string[] {
  const out: string[] = [];
  const walk = (x: PMNode) => {
    if (x.type === 'citation' && typeof x.attrs?.citationId === 'string')
      out.push(x.attrs.citationId);
    for (const c of x.content ?? []) walk(c);
  };
  walk(n);
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Gather everything from this device's database. */
export async function gatherExport(
  store: Store,
  editions: Edition[],
  account: string,
): Promise<ExportInput> {
  const docs = await store.db.query<DocumentSummary>(
    `select id, kind, note_kind, title, status, meta_updated_at, updated_at, created_at,
            deleted_at, '' as body_text, body_dirty
       from document where deleted_at is null order by created_at`,
  );
  const documents = [];
  for (const d of docs) documents.push({ ...d, body: await store.bodyJson(d.id) });
  const marks = await store.study.marks();
  const citations = await store.study.citations();
  // The words each library citation points at, as anchored, hashed here.
  const passageHashes = new Map<string, string>();
  for (const r of await store.db.query<{ id: string; exact: string }>(
    'select c.id, a.exact from citation c join anchor a on a.id = c.anchor_id',
  ))
    passageHashes.set(r.id, await sha256Hex(r.exact));
  // Edition hashes come from the server; an export made offline goes without.
  const used = [
    ...new Set([
      ...marks.map((m) => m.edition_id),
      ...citations.flatMap((c) => (c.edition_id ? [c.edition_id] : [])),
    ]),
  ];
  let editionHashes: EditionHash[] | undefined;
  try {
    editionHashes = used.length ? await fetchManifest(used.slice(0, 100)) : [];
  } catch {
    editionHashes = undefined;
  }
  const anchors = new Map(
    (
      await store.db.query<{ id: string; prefix: string | null; suffix: string | null }>(
        'select id, prefix, suffix from anchor',
      )
    ).map((a) => [a.id, a]),
  );
  return {
    documents,
    projects: await store.study.projects(),
    placements: await store.study.outline(),
    marks: marks.map((m) => ({
      ...m,
      prefix: anchors.get(m.anchor_id)?.prefix ?? '',
      suffix: anchors.get(m.anchor_id)?.suffix ?? '',
    })),
    editions,
    citations,
    sources: await store.db.query<Source>('select * from source'),
    editionHashes,
    passageHashes,
    exportedAt: new Date(),
    account,
  };
}

export function zipArchive(files: Map<string, string>, folder: string): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, text] of files) entries[`${folder}/${path}`] = strToU8(text);
  return zipSync(entries, { level: 6 });
}

/** Hand a file to the browser to save (on iPad: the share sheet / Files). */
export function saveFile(bytes: Uint8Array | string, name: string, type: string) {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
