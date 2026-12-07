import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Edition } from '../api.ts';
import { buildArchiveFiles, type ExportInput, safeName, zipArchive } from './archive.ts';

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
      { id: 'i2', project_id: 'p1', document_id: 'd2', sort_key: 'a0' },
      { id: 'i1', project_id: 'p1', document_id: 'd1', sort_key: 'a1' },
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
    expect(first).toContain('series: "Romans"');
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

  it('zips under one folder and makes safe names', () => {
    const zip = unzipSync(zipArchive(new Map([['README.md', 'hi']]), 'Export'));
    expect(strFromU8(zip['Export/README.md'] ?? new Uint8Array())).toBe('hi');
    expect(safeName('a/b: c?')).toBe('a b c');
    expect(safeName('...')).toBe('Untitled');
  });
});
