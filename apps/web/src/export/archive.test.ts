import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Edition } from '../api.ts';
import {
  buildArchiveFiles,
  compileProject,
  type ExportInput,
  headingSlug,
  relativePath,
  safeName,
  zipArchive,
} from './archive.ts';

const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const t = '2026-12-01T10:00:00.000Z';
const docMeta = (id: string, title: string, kind = 'sermon') => ({
  id,
  kind,
  note_kind: null,
  title,
  status: 'drafting',
  meta_updated_at: t,
  updated_at: t,
  created_at: t,
  deleted_at: null,
  body_text: '',
  body_dirty: 0,
});
const kjv: Edition = {
  id: 'e1',
  title: 'King James Version',
  abbreviation: 'KJV',
  language: 'en',
  versification: null,
  license_status: 'public_domain',
  license_name: null,
  license_url: null,
  rights_note: null,
  attribution_text: null,
  text_locked: false,
  source_url: null,
  private: false,
  work_title: 'Bible',
  work_kind: 'scripture',
};

const input = (): ExportInput =>
  ({
    documents: [
      { ...docMeta('d1', 'Grace: part 1'), body: doc('First.') },
      { ...docMeta('d2', 'Grace: part 2'), body: doc('Second.') },
      { ...docMeta('d3', 'Loose note', 'note'), body: doc('Note.') },
    ],
    projects: [
      {
        id: 'p1',
        title: 'Romans',
        description: null,
        kind: 'sermon_series',
        status: 'active',
        updated_at: t,
      },
    ],
    placements: [
      {
        id: 'i2',
        project_id: 'p1',
        document_id: 'd2',
        parent_item_id: null,
        role: 'manuscript',
        sort_key: 'a0',
      },
      {
        id: 'i1',
        project_id: 'p1',
        document_id: 'd1',
        parent_item_id: null,
        role: 'manuscript',
        sort_key: 'a1',
      },
    ],
    marks: [
      {
        kind: 'highlight',
        id: 'm1',
        anchor_id: 'a1',
        edition_id: 'e1',
        section_id: null,
        start_passage_id: 'x',
        start_offset: 0,
        end_passage_id: 'x',
        end_offset: 5,
        exact: 'Jesus wept.',
        label: 'John 11:35',
        status: 'ok',
        style_id: null,
        color: null,
        style_name: 'Yellow',
        comment: 'Shortest verse',
        title: null,
        tags: ['grief'],
        created_at: t,
        updated_at: t,
        prefix: '35 ',
        suffix: ' 36',
      },
    ],
    editions: [kjv],
    exportedAt: new Date(t),
    account: 'Reader',
  }) as unknown as ExportInput;

describe('export archive', () => {
  it('writes series as numbered folders, with front matter', () => {
    const files = buildArchiveFiles(input());
    const first = files.get('writing/Romans/01 Grace part 2.md');
    expect(first).toContain('project: "Romans"');
    expect(first).toContain('Second.');
    expect(files.has('writing/Romans/02 Grace part 1.md')).toBe(true);
    expect(files.has('writing/Loose note.md')).toBe(true);
  });

  it('lists sources, highlights and annotations', () => {
    const files = buildArchiveFiles(input());
    expect(files.get('SOURCES.md')).toContain('Public domain.');
    expect(files.get('highlights-and-bookmarks.md')).toContain('> Jesus wept.');
    const ld = JSON.parse(files.get('library.jsonld') ?? '');
    const anno = ld['@graph'].find((g: { type?: string }) => g.type === 'Annotation');
    expect(anno.target.selector).toEqual({
      type: 'TextQuoteSelector',
      exact: 'Jesus wept.',
      prefix: '35 ',
      suffix: ' 36',
    });
    const csl = JSON.parse(files.get('sources.csl.json') ?? '');
    expect(csl[0]).toMatchObject({ id: 'e1', title: 'King James Version' });
  });

  it('turns citations into footnotes and lists sources outside the library', () => {
    const inp = input();
    const body = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '“Jesus wept.”' },
            { type: 'citation', attrs: { citationId: 'c1' } },
            { type: 'text', text: ' And Stott.' },
            { type: 'citation', attrs: { citationId: 'c2' } },
          ],
        },
      ],
    };
    (inp.documents[2] as { body: unknown }).body = body;
    const base = {
      quoted_text: null,
      lead_in: null,
      comment: null,
      locator: null,
      verification: 'unverified' as const,
      verified_at: null,
      deleted_at: null,
      label: null,
      edition_id: null,
      section_id: null,
      start_passage_id: null,
      anchor_status: null,
      anchor_id: null,
      source_id: null,
    };
    inp.citations = [
      {
        ...base,
        id: 'c1',
        kind: 'quotation',
        anchor_id: 'a1',
        edition_id: 'e1',
        label: 'John 11:35, KJV',
      },
      { ...base, id: 'c2', kind: 'paraphrase', source_id: 's1', locator: 'p. 34' },
    ];
    inp.sources = [
      {
        id: 's1',
        kind: 'book',
        title: 'The Cross of Christ',
        author: 'John Stott',
        publisher: 'IVP',
        issued: '1986',
        note: null,
        updated_at: t,
      },
    ];
    const files = buildArchiveFiles(inp);
    expect(files.get('writing/Loose note.md')).toContain(
      '[^1]: John 11:35 (KJV).\n[^2]: John Stott, *The Cross of Christ* (IVP, 1986), p. 34.',
    );
    expect(files.get('SOURCES.md')).toContain('## Sources outside the library');
    const csl = JSON.parse(files.get('sources.csl.json') ?? '');
    expect(csl.map((c: { id: string }) => c.id)).toEqual(['e1', 's1']);
  });

  it('nests outline sections as folders, and compiles a manuscript with continuous footnotes', () => {
    const inp = input();
    const entry = (id: string, extra: Record<string, unknown>) => ({
      id,
      project_id: 'p1',
      parent_item_id: null,
      role: 'manuscript',
      label: null,
      document_id: null,
      bookmark_id: null,
      highlight_id: null,
      edition_id: null,
      ...extra,
    });
    inp.placements = [
      entry('part', { label: 'Part One', sort_key: '0001' }),
      entry('i1', { document_id: 'd1', parent_item_id: 'part', sort_key: '0001' }),
      entry('i2', { document_id: 'd2', sort_key: '0002' }),
      entry('i3', { document_id: 'd3', role: 'research', sort_key: '0001' }),
    ] as unknown as ExportInput['placements'];
    const files = buildArchiveFiles(inp);
    expect(files.has('writing/Romans/01 Part One/01 Grace part 1.md')).toBe(true);
    expect(files.has('writing/Romans/02 Grace part 2.md')).toBe(true);
    expect(files.has('writing/Romans/Research/01 Loose note.md')).toBe(true);

    const cite = (id: string) => ({ type: 'citation', attrs: { citationId: id } });
    const bodies = new Map([
      [
        'd1',
        {
          title: 'One',
          body: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A.' }, cite('x')] }],
          },
        },
      ],
      [
        'd2',
        {
          title: 'Two',
          body: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B.' }, cite('y')] }],
          },
        },
      ],
    ]);
    const md = compileProject(
      inp.projects[0] as ExportInput['projects'][number],
      inp.placements,
      bodies,
      (id) => `Note ${id}.`,
    );
    expect(md).toBe(
      '# Romans\n\n## Part One\n\n### One\n\nA.[^1]\n\n## Two\n\nB.[^2]\n\n[^1]: Note x.\n[^2]: Note y.\n',
    );
  });

  it('links documents to each other by relative path, and keeps their editor JSON', () => {
    const base = input();
    const loose = base.documents[2];
    if (!loose) throw new Error('fixture');
    loose.body = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'See ' },
            { type: 'docLink', attrs: { documentId: 'd1', blockId: 'h9', label: 'Old name' } },
            { type: 'text', text: ' and ' },
            { type: 'docLink', attrs: { documentId: 'gone', blockId: '', label: 'Deleted one' } },
          ],
        },
      ],
    };
    const d1 = base.documents[0];
    if (!d1) throw new Error('fixture');
    d1.body = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2, blockId: 'h9' },
          content: [{ type: 'text', text: 'Grace, Abounding!' }],
        },
      ],
    };
    const files = buildArchiveFiles(base);
    expect(files.get('writing/Loose note.md')).toContain(
      'See [Grace: part 1](Romans/02%20Grace%20part%201.md#grace-abounding) and Deleted one',
    );
    const json = JSON.parse(files.get('prosemirror/d3.json') ?? '');
    expect(json).toMatchObject({ id: 'd3', title: 'Loose note', body: loose.body });
  });

  it('writes a manifest with edition and passage hashes', () => {
    const base = input();
    const d1 = base.documents[0];
    if (!d1) throw new Error('fixture');
    d1.body = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'citation', attrs: { citationId: 'c1' } }] },
      ],
    };
    const cite = {
      id: 'c1',
      kind: 'quotation',
      edition_id: 'e1',
      label: 'John 11:35, KJV',
      source_id: null,
      verification: 'verified',
      verified_at: t,
    };
    const unused = { ...cite, id: 'c2' };
    const files = buildArchiveFiles({
      ...base,
      citations: [cite, unused] as unknown as ExportInput['citations'],
      editionHashes: [{ id: 'e1', content_hash: 'abc', passages: 3, package_version: '3.3' }],
      passageHashes: new Map([['c1', 'def']]),
    });
    const m = JSON.parse(files.get('manifest.json') ?? '');
    expect(m.editions).toEqual([
      {
        id: 'e1',
        title: 'King James Version',
        abbreviation: 'KJV',
        license_status: 'public_domain',
        content_hash: 'abc',
        passages: 3,
        package_version: '3.3',
      },
    ]);
    expect(m.citations).toEqual([
      expect.objectContaining({ id: 'c1', documents: ['d1'], passage_hash: 'def' }),
    ]);
    expect(m.documents).toContainEqual(
      expect.objectContaining({ id: 'd3', markdown: 'writing/Loose note.md' }),
    );
    // Exported offline: no edition hashes, and the README says so.
    const offline = buildArchiveFiles(base);
    expect(JSON.parse(offline.get('manifest.json') ?? '').editions[0].content_hash).toBeNull();
    expect(offline.get('README.md')).toContain('Exported offline');
  });

  it('works out relative paths and heading ids', () => {
    expect(relativePath('writing/A/x.md', 'writing/B/C/y.md')).toBe('../B/C/y.md');
    expect(relativePath('writing/x.md', 'writing/y.md')).toBe('y.md');
    expect(headingSlug('Grace, Abounding!  Now')).toBe('grace-abounding-now');
  });

  it('zips under one folder and makes safe names', () => {
    const zip = unzipSync(zipArchive(new Map([['README.md', 'hi']]), 'Export'));
    expect(strFromU8(zip['Export/README.md'] ?? new Uint8Array())).toBe('hi');
    expect(safeName('a/b: c?')).toBe('a b c');
    expect(safeName('...')).toBe('Untitled');
  });
});
