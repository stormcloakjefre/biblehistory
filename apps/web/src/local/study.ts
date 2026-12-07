/**
 * The reading layer on this device (milestone 1.4): highlights, bookmarks,
 * tags and reading positions. Like documents, every change is written to the
 * local database first and queued for the server (apps/api/src/study-sync.ts);
 * nothing here waits for the network.
 *
 * Highlight styles and tags get ids derived from the account and the style
 * slot or tag name, so two devices that create "grace" offline make the same
 * record rather than two that collide on the server's unique name.
 */
import type { AnchorDraft, CitationKind, SourceFields } from '@rlw/core';
import type { Row, SqlValue, Statement } from './db.ts';
import type { Store } from './store.ts';

export const STUDY_TABLES = [
  'study.anchor',
  'study.highlight',
  'study.highlight_style',
  'study.bookmark',
  'study.tag',
  'study.tagging',
  'study.reading_position',
  'writing.project',
  'writing.project_item',
  'writing.source',
  'writing.citation',
] as const;
export type StudyTable = (typeof STUDY_TABLES)[number];
export const isStudyTable = (t: string): t is StudyTable =>
  (STUDY_TABLES as readonly string[]).includes(t);

/** Local columns of each table, and the key column. */
const COLUMNS: Record<StudyTable, { key: string; cols: string[] }> = {
  'study.anchor': {
    key: 'id',
    cols: [
      'id',
      'edition_id',
      'section_id',
      'start_passage_id',
      'start_offset',
      'end_passage_id',
      'end_offset',
      'exact',
      'prefix',
      'suffix',
      'start_text_version',
      'end_text_version',
      'label',
      'status',
      'created_at',
    ],
  },
  'study.highlight': {
    key: 'id',
    cols: ['id', 'anchor_id', 'style_id', 'comment', 'created_at', 'updated_at', 'deleted_at'],
  },
  'study.highlight_style': {
    key: 'id',
    cols: ['id', 'name', 'color', 'meaning', 'sort_key', 'updated_at', 'deleted_at'],
  },
  'study.bookmark': {
    key: 'id',
    cols: ['id', 'anchor_id', 'kind', 'title', 'note', 'created_at', 'updated_at', 'deleted_at'],
  },
  'study.tag': { key: 'id', cols: ['id', 'name', 'parent_id', 'updated_at', 'deleted_at'] },
  'study.tagging': { key: 'id', cols: ['id', 'tag_id', 'highlight_id', 'bookmark_id'] },
  'study.reading_position': {
    key: 'edition_id',
    cols: ['edition_id', 'section_id', 'passage_id', 'char_offset', 'device_label', 'updated_at'],
  },
  'writing.project': {
    key: 'id',
    cols: ['id', 'title', 'description', 'kind', 'status', 'updated_at', 'deleted_at'],
  },
  'writing.project_item': {
    key: 'id',
    cols: ['id', 'project_id', 'document_id', 'sort_key', 'updated_at', 'deleted_at'],
  },
  'writing.source': {
    key: 'id',
    cols: [
      'id',
      'kind',
      'title',
      'author',
      'editor',
      'translator',
      'container_title',
      'publisher',
      'place',
      'issued',
      'edition',
      'volume',
      'issue',
      'pages',
      'url',
      'accessed',
      'doi',
      'isbn',
      'note',
      'updated_at',
      'deleted_at',
    ],
  },
  'writing.citation': {
    key: 'id',
    cols: [
      'id',
      'anchor_id',
      'source_id',
      'kind',
      'quoted_text',
      'lead_in',
      'comment',
      'locator',
      'verification',
      'verified_at',
      'created_at',
      'updated_at',
      'deleted_at',
    ],
  },
};
const local = (t: StudyTable) => t.slice(t.indexOf('.') + 1);

/** The fields the server accepts for each table (the rest are the server's own). */
const SENT: Record<StudyTable, string[]> = {
  'study.anchor': COLUMNS['study.anchor'].cols.filter((c) => c !== 'status' && c !== 'created_at'),
  'study.highlight': ['id', 'anchor_id', 'style_id', 'comment', 'updated_at', 'deleted_at'],
  'study.highlight_style': COLUMNS['study.highlight_style'].cols,
  'study.bookmark': ['id', 'anchor_id', 'kind', 'title', 'note', 'updated_at', 'deleted_at'],
  'study.tag': COLUMNS['study.tag'].cols,
  'study.tagging': COLUMNS['study.tagging'].cols,
  'study.reading_position': COLUMNS['study.reading_position'].cols,
  'writing.project': COLUMNS['writing.project'].cols,
  'writing.project_item': COLUMNS['writing.project_item'].cols,
  'writing.source': COLUMNS['writing.source'].cols,
  // The device asks for a check (verification); the server records it (verified_at).
  'writing.citation': COLUMNS['writing.citation'].cols.filter(
    (c) => c !== 'verified_at' && c !== 'created_at',
  ),
};

export type ProjectKind = 'general' | 'sermon_series' | 'book' | 'article_series' | 'study';
export interface Project {
  id: string;
  title: string;
  description: string | null;
  kind: ProjectKind;
  status: string;
  updated_at: string;
}
export interface ProjectItem {
  id: string;
  project_id: string;
  document_id: string;
  sort_key: string;
}

/** A source outside the library (2.1). */
export interface Source extends SourceFields {
  id: string;
  note: string | null;
  updated_at: string;
}
export type SourceInput = Omit<Source, 'id' | 'updated_at'>;

/** A citation with what the footnote and click-through need. */
export interface Citation {
  id: string;
  kind: CitationKind;
  quoted_text: string | null;
  lead_in: string | null;
  comment: string | null;
  locator: string | null;
  verification: 'unverified' | 'needs_verification' | 'verified';
  verified_at: string | null;
  deleted_at: string | null;
  anchor_id: string | null;
  source_id: string | null;
  /** The library passage, when it cites one. */
  label: string | null;
  edition_id: string | null;
  section_id: string | null;
  start_passage_id: string | null;
  anchor_status: string | null;
}
export type CitationPatch = Partial<
  Pick<Citation, 'kind' | 'lead_in' | 'comment' | 'locator' | 'quoted_text' | 'deleted_at'>
>;

const SOURCE_FIELDS = COLUMNS['writing.source'].cols.filter(
  (c) => !['id', 'updated_at', 'deleted_at'].includes(c),
);

/** The six highlight colours. Their names are the user's to change ("Promise", "Christology"…). */
export const DEFAULT_STYLES = [
  { slot: 1, name: 'Yellow', color: '#f2c94c' },
  { slot: 2, name: 'Green', color: '#6fcf97' },
  { slot: 3, name: 'Blue', color: '#56ccf2' },
  { slot: 4, name: 'Pink', color: '#f78fb3' },
  { slot: 5, name: 'Purple', color: '#bb9af7' },
  { slot: 6, name: 'Orange', color: '#f2994a' },
];
/** Default styles are dated long ago, so a rename on any device always wins over a fresh seed. */
const SEED_TIME = '2000-01-01T00:00:00.000Z';

const now = () => new Date().toISOString();

/** A UUID derived from a name: the same input gives the same id on every device. */
export async function derivedId(name: string): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rlw:${name}`)),
  ).slice(0, 16);
  hash[6] = ((hash[6] as number) & 0x0f) | 0x50; // version 5 layout (name-based)
  hash[8] = ((hash[8] as number) & 0x3f) | 0x80;
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface HighlightStyle {
  id: string;
  name: string;
  color: string;
  meaning: string | null;
  sort_key: string;
}

/** Where a new anchor is: built by the reader from its passages (makeAnchor). */
export interface AnchorInput extends AnchorDraft {
  editionId: string;
  sectionId: string | null;
  label: string;
  startVersion: number;
  endVersion: number;
}

/** A highlight or bookmark as listed and painted. */
export interface Mark {
  kind: 'highlight' | 'bookmark';
  id: string;
  anchor_id: string;
  edition_id: string;
  section_id: string | null;
  start_passage_id: string;
  start_offset: number;
  end_passage_id: string;
  end_offset: number;
  exact: string;
  label: string;
  status: string;
  style_id: string | null;
  color: string | null;
  style_name: string | null;
  /** The highlight's comment, or the bookmark's note. */
  comment: string | null;
  title: string | null;
  created_at: string;
  updated_at: string;
  tags: string[];
}

export interface ReadingPosition {
  edition_id: string;
  section_id: string | null;
  passage_id: string;
  char_offset: number;
  device_label: string | null;
  updated_at: string;
}

export interface MarkFilter {
  kind?: 'highlight' | 'bookmark';
  editionId?: string;
  styleId?: string;
  tag?: string;
  text?: string;
}

const MARKS_SQL = `
  select * from (
    select 'highlight' as kind, h.id, h.anchor_id, a.edition_id, a.section_id,
           a.start_passage_id, a.start_offset, a.end_passage_id, a.end_offset, a.exact,
           a.label, a.status, h.style_id, s.color, s.name as style_name, h.comment,
           null as title, h.created_at, h.updated_at,
           (select group_concat(t.name, char(31)) from tagging g join tag t on t.id = g.tag_id
             where g.highlight_id = h.id and t.deleted_at is null) as tags
      from highlight h join anchor a on a.id = h.anchor_id
      left join highlight_style s on s.id = h.style_id
     where h.deleted_at is null
    union all
    select 'bookmark', b.id, b.anchor_id, a.edition_id, a.section_id,
           a.start_passage_id, a.start_offset, a.end_passage_id, a.end_offset, a.exact,
           a.label, a.status, null, null, null, b.note, b.title, b.created_at, b.updated_at,
           (select group_concat(t.name, char(31)) from tagging g join tag t on t.id = g.tag_id
             where g.bookmark_id = b.id and t.deleted_at is null)
      from bookmark b join anchor a on a.id = b.anchor_id
     where b.deleted_at is null
  ) m`;

export class StudyStore {
  constructor(
    private store: Store,
    private userId: string,
  ) {}

  private get db() {
    return this.store.db;
  }

  // ------------------------------------------------------------- reading
  async styles(): Promise<HighlightStyle[]> {
    await this.ensureStyles();
    return this.db.query<HighlightStyle>(
      `select id, name, color, meaning, sort_key from highlight_style
        where deleted_at is null order by sort_key, name`,
    );
  }

  async marks(filter: MarkFilter = {}): Promise<Mark[]> {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filter.kind) {
      where.push('kind = ?');
      params.push(filter.kind);
    }
    if (filter.editionId) {
      where.push('edition_id = ?');
      params.push(filter.editionId);
    }
    if (filter.styleId) {
      where.push('style_id = ?');
      params.push(filter.styleId);
    }
    if (filter.tag) {
      where.push(`(char(31) || coalesce(tags, '') || char(31)) like ?`);
      params.push(`%\u001f${filter.tag}\u001f%`);
    }
    const words = (filter.text ?? '').trim().split(/\s+/).filter(Boolean);
    for (const w of words) {
      where.push(
        `(exact || ' ' || label || ' ' || coalesce(comment, '') || ' ' || coalesce(title, '')
          || ' ' || coalesce(tags, '') || ' ' || coalesce(style_name, '')) like ? escape '\\'`,
      );
      params.push(`%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    const rows = await this.db.query<Row & { tags: string | null }>(
      `${MARKS_SQL} ${where.length ? `where ${where.join(' and ')}` : ''}
       order by updated_at desc limit 1000`,
      params,
    );
    return rows.map((r) => ({
      ...(r as unknown as Mark),
      tags: r.tags ? (r.tags as string).split('\u001f').sort() : [],
    }));
  }

  async tagNames(): Promise<string[]> {
    const rows = await this.db.query<{ name: string }>(
      'select name from tag where deleted_at is null order by name collate nocase',
    );
    return rows.map((r) => r.name);
  }

  /** Reading positions, most recent first ("Continue reading"). */
  positions(): Promise<ReadingPosition[]> {
    return this.db.query<ReadingPosition>(
      'select * from reading_position order by updated_at desc limit 20',
    );
  }

  async position(editionId: string): Promise<ReadingPosition | undefined> {
    return (
      await this.db.query<ReadingPosition>('select * from reading_position where edition_id = ?', [
        editionId,
      ])
    )[0];
  }

  // ------------------------------------------------------------- writing
  async createHighlight(input: AnchorInput, styleId: string | null): Promise<string> {
    const anchorId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const t = now();
    await this.write([
      ...this.anchorStatements(anchorId, input, t),
      ...this.put('study.highlight', {
        id,
        anchor_id: anchorId,
        style_id: styleId,
        comment: null,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }),
    ]);
    return id;
  }

  async updateHighlight(id: string, patch: { style_id?: string | null; comment?: string | null }) {
    await this.patch('study.highlight', id, patch);
  }

  async deleteHighlight(id: string) {
    const t = now();
    await this.patch('study.highlight', id, { deleted_at: t });
  }

  async createBookmark(input: AnchorInput, title: string | null): Promise<string> {
    const anchorId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const t = now();
    await this.write([
      ...this.anchorStatements(anchorId, input, t),
      ...this.put('study.bookmark', {
        id,
        anchor_id: anchorId,
        kind: 'passage',
        title,
        note: null,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }),
    ]);
    return id;
  }

  async updateBookmark(id: string, patch: { title?: string | null; note?: string | null }) {
    await this.patch('study.bookmark', id, patch);
  }

  async deleteBookmark(id: string) {
    await this.patch('study.bookmark', id, { deleted_at: now() });
  }

  async updateStyle(id: string, patch: { name?: string; meaning?: string | null }) {
    await this.patch('study.highlight_style', id, patch);
  }

  /** Sets the tags of a highlight or bookmark to exactly these names. */
  setTags(target: { highlight_id: string } | { bookmark_id: string }, names: string[]) {
    return this.serial(() => this.applyTags(target, names));
  }

  private async applyTags(
    target: { highlight_id: string } | { bookmark_id: string },
    names: string[],
  ) {
    const column = 'highlight_id' in target ? 'highlight_id' : 'bookmark_id';
    const targetId = 'highlight_id' in target ? target.highlight_id : target.bookmark_id;
    const wanted = new Map<string, string>();
    for (const raw of names) {
      const name = raw.trim().replace(/\s+/g, ' ').slice(0, 80);
      if (name) wanted.set(name.toLowerCase(), name);
    }
    const existing = await this.db.query<{ id: string; tag_id: string; lname: string }>(
      `select g.id, g.tag_id, lower(t.name) as lname from tagging g join tag t on t.id = g.tag_id
        where g.${column} = ?`,
      [targetId],
    );
    const stmts: Statement[] = [];
    for (const g of existing) {
      if (wanted.has(g.lname)) wanted.delete(g.lname);
      else
        stmts.push(
          { sql: 'delete from tagging where id = ?', params: [g.id] },
          ...this.queue('study.tagging', g.id, 'delete', {
            id: g.id,
            tag_id: g.tag_id,
            highlight_id: column === 'highlight_id' ? targetId : null,
            bookmark_id: column === 'bookmark_id' ? targetId : null,
          }),
        );
    }
    const t = now();
    for (const [lname, name] of wanted) {
      const tagId = await derivedId(`${this.userId}:tag:${lname}`);
      const [tag] = await this.db.query<{ deleted_at: string | null }>(
        'select deleted_at from tag where id = ?',
        [tagId],
      );
      if (!tag || tag.deleted_at)
        stmts.push(
          ...this.put('study.tag', {
            id: tagId,
            name,
            parent_id: null,
            updated_at: t,
            deleted_at: null,
          }),
        );
      const tagging = {
        id: crypto.randomUUID(),
        tag_id: tagId,
        highlight_id: column === 'highlight_id' ? targetId : null,
        bookmark_id: column === 'bookmark_id' ? targetId : null,
      };
      stmts.push(...this.put('study.tagging', tagging, 'insert'));
    }
    if (stmts.length) await this.write(stmts);
  }

  /** Where the reader is in an edition; kept per edition, newest wins across devices. */
  async savePosition(p: Omit<ReadingPosition, 'updated_at' | 'device_label'>) {
    const current = await this.position(p.edition_id);
    if (
      current &&
      current.passage_id === p.passage_id &&
      current.section_id === p.section_id &&
      current.char_offset === p.char_offset
    )
      return;
    await this.write(
      this.put('study.reading_position', {
        ...p,
        device_label: deviceLabel(),
        updated_at: now(),
      }),
    );
  }

  // ------------------------------------------- series and other projects
  projects(): Promise<Project[]> {
    return this.db.query<Project>(
      `select id, title, description, kind, status, updated_at from project
        where deleted_at is null order by lower(title)`,
    );
  }

  /** Which project each document is in (documents in none are absent). */
  async placements(): Promise<ProjectItem[]> {
    return this.db.query<ProjectItem>(
      `select i.id, i.project_id, i.document_id, i.sort_key from project_item i
         join project p on p.id = i.project_id and p.deleted_at is null
        where i.deleted_at is null order by i.project_id, i.sort_key`,
    );
  }

  async createProject(title: string, kind: ProjectKind = 'sermon_series'): Promise<string> {
    const id = crypto.randomUUID();
    await this.write(
      this.put('writing.project', {
        id,
        title: title.trim().slice(0, 300) || 'Untitled series',
        description: null,
        kind,
        status: 'drafting',
        updated_at: now(),
        deleted_at: null,
      }),
    );
    return id;
  }

  updateProject(id: string, patch: Partial<Pick<Project, 'title' | 'description' | 'kind'>>) {
    return this.patch('writing.project', id, patch);
  }

  /** Delete a series; its documents stay, outside any series. */
  deleteProject(id: string) {
    return this.serial(async () => {
      const t = now();
      const items = await this.db.query<Row>(
        'select * from project_item where project_id = ? and deleted_at is null',
        [id],
      );
      const [row] = await this.db.query<Row>('select * from project where id = ?', [id]);
      if (!row) return;
      await this.write([
        ...items.flatMap((i) =>
          this.put('writing.project_item', { ...i, deleted_at: t, updated_at: t }),
        ),
        ...this.put('writing.project', { ...row, deleted_at: t, updated_at: t }),
      ]);
    });
  }

  /**
   * Put a document in one series (or none), at the end. The place has an id
   * derived from the series and document, so two devices doing this offline
   * agree.
   */
  setDocumentProject(documentId: string, projectId: string | null) {
    return this.serial(async () => {
      const t = now();
      const current = await this.db.query<Row>(
        'select * from project_item where document_id = ? and deleted_at is null',
        [documentId],
      );
      const stmts: Statement[] = [];
      for (const i of current)
        if (i.project_id !== projectId)
          stmts.push(...this.put('writing.project_item', { ...i, deleted_at: t, updated_at: t }));
      if (projectId && !current.some((i) => i.project_id === projectId)) {
        const [last] = await this.db.query<{ k: string | null }>(
          'select max(sort_key) as k from project_item where project_id = ? and deleted_at is null',
          [projectId],
        );
        stmts.push(
          ...this.put('writing.project_item', {
            id: await derivedId(`${this.userId}:item:${projectId}:${documentId}`),
            project_id: projectId,
            document_id: documentId,
            sort_key: nextKey(last?.k ?? null),
            updated_at: t,
            deleted_at: null,
          }),
        );
      }
      if (stmts.length) await this.write(stmts);
    });
  }

  /** Swap a document with its neighbour in the series order. */
  moveInProject(projectId: string, documentId: string, by: -1 | 1) {
    return this.serial(async () => {
      const items = await this.db.query<Row>(
        `select * from project_item where project_id = ? and deleted_at is null
          order by sort_key, id`,
        [projectId],
      );
      const i = items.findIndex((x) => x.document_id === documentId);
      const j = i + by;
      const a = items[i];
      const b = items[j];
      if (!a || !b) return;
      const t = now();
      // Give every item a fresh, distinct key in the new order.
      [items[i], items[j]] = [b, a];
      const stmts: Statement[] = [];
      for (const [n, item] of items.entries()) {
        const key = String(n + 1).padStart(4, '0');
        if (item.sort_key !== key)
          stmts.push(
            ...this.put('writing.project_item', { ...item, sort_key: key, updated_at: t }),
          );
      }
      await this.write(stmts);
    });
  }

  // ---------------------------------------------------------- citations
  /** Cite a passage in the library: its anchor and the citation, written together. */
  async citeLibrary(input: AnchorInput, kind: CitationKind): Promise<string> {
    const anchorId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const t = now();
    await this.write([
      ...this.anchorStatements(anchorId, input, t),
      ...this.put('writing.citation', {
        id,
        anchor_id: anchorId,
        source_id: null,
        kind,
        quoted_text: kind === 'quotation' ? input.exact : null,
        lead_in: null,
        comment: null,
        locator: null,
        verification: 'unverified',
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }),
    ]);
    return id;
  }

  /** Cite a source outside the library. */
  async citeSource(
    sourceId: string,
    c: { kind: CitationKind } & Omit<CitationPatch, 'kind' | 'deleted_at'>,
  ): Promise<string> {
    const id = crypto.randomUUID();
    const t = now();
    const quoted = c.quoted_text?.trim() || null;
    await this.write(
      this.put('writing.citation', {
        id,
        anchor_id: null,
        source_id: sourceId,
        kind: c.kind === 'quotation' && !quoted ? 'reference' : c.kind,
        quoted_text: quoted,
        lead_in: c.lead_in?.trim() || null,
        comment: c.comment?.trim() || null,
        locator: c.locator?.trim() || null,
        verification: 'unverified',
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }),
    );
    return id;
  }

  /**
   * Mark a citation as checked against its source, or not. Shown at once; the
   * server records the check, or answers that the source has changed.
   */
  setChecked(id: string, checked: boolean) {
    return this.patch('writing.citation', id, {
      verification: checked ? 'verified' : 'unverified',
      verified_at: checked ? now() : null,
    });
  }

  /**
   * Change how a citation reads. Changing a checked citation's words or place
   * means it needs checking again; changing only its lead-in or comment keeps
   * the check, without claiming a new one.
   */
  updateCitation(id: string, patch: CitationPatch) {
    return this.serial(async () => {
      const [row] = await this.db.query<Row>('select * from citation where id = ?', [id]);
      if (!row) return;
      const next: Row = { ...row, ...patch, updated_at: now() };
      const reworded = (['kind', 'quoted_text', 'locator'] as const).some(
        (k) => k in patch && (patch[k] ?? null) !== (row[k] ?? null),
      );
      if (reworded && row.verification === 'verified') {
        next.verification = 'needs_verification';
        next.verified_at = null;
      }
      const spec = COLUMNS['writing.citation'];
      await this.write([
        { sql: upsertSql('writing.citation'), params: spec.cols.map((c) => toSql(next[c])) },
        // The server keeps its own record of a check unless asked for a new one.
        ...this.queue('writing.citation', id, 'upsert', {
          ...next,
          verification: next.verification === 'verified' ? 'needs_verification' : next.verification,
        }),
      ]);
    });
  }

  /** Citations by id (deleted ones too: a document may still hold them). */
  async citations(ids?: string[]): Promise<Citation[]> {
    const rows = await this.db.query<Citation>(
      `select c.id, c.kind, c.quoted_text, c.lead_in, c.comment, c.locator, c.verification,
              c.verified_at, c.deleted_at, c.anchor_id, c.source_id, a.label, a.edition_id, a.section_id,
              a.start_passage_id, a.status as anchor_status
         from citation c left join anchor a on a.id = c.anchor_id
        ${ids ? `where c.id in (${ids.map(() => '?').join(',') || 'null'})` : ''}`,
      ids ?? [],
    );
    return rows;
  }

  sources(): Promise<Source[]> {
    return this.db.query<Source>(
      `select * from source where deleted_at is null order by lower(coalesce(author, '')), lower(title)`,
    );
  }

  /** Sources by id, deleted ones too (an old footnote still names its source). */
  sourcesById(ids: string[]): Promise<Source[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.db.query<Source>(
      `select * from source where id in (${ids.map(() => '?').join(',')})`,
      ids,
    );
  }

  async createSource(input: SourceInput): Promise<string> {
    const id = crypto.randomUUID();
    await this.write(
      this.put('writing.source', {
        ...cleanSource(input),
        id,
        updated_at: now(),
        deleted_at: null,
      }),
    );
    return id;
  }

  updateSource(id: string, input: SourceInput) {
    return this.patch('writing.source', id, cleanSource(input));
  }

  deleteSource(id: string) {
    return this.patch('writing.source', id, { deleted_at: now() });
  }

  // ---------------------------------------------- used by the sync engine
  /** A row from the server. A change of ours still waiting to be sent wins until the server decides. */
  async applyServerRow(table: StudyTable, row: Record<string, unknown>) {
    const spec = COLUMNS[table];
    const key = String(row[spec.key]);
    const [pending] = await this.db.query<{ n: number }>(
      'select count(*) as n from outbox where tbl = ? and row_id = ?',
      [table, key],
    );
    if ((pending?.n ?? 0) > 0) return;
    await this.db.query(
      upsertSql(table),
      spec.cols.map((c) => toSql(row[c])),
    );
  }

  async removeServerRow(table: StudyTable, id: string) {
    await this.db.query(`delete from ${local(table)} where ${COLUMNS[table].key} = ?`, [id]);
  }

  /** The server kept a newer version of a row we sent: take it, unless we changed it again since. */
  async acceptServerRow(table: StudyTable, row: Record<string, unknown>, sentSeq: number) {
    const spec = COLUMNS[table];
    const [newer] = await this.db.query<{ n: number }>(
      'select count(*) as n from outbox where tbl = ? and row_id = ? and seq > ?',
      [table, String(row[spec.key]), sentSeq],
    );
    if ((newer?.n ?? 0) > 0) return;
    await this.db.query(
      upsertSql(table),
      spec.cols.map((c) => toSql(row[c])),
    );
  }

  // ------------------------------------------------------------- helpers
  private seeded = false;
  /** The six colours exist on every device, with the same ids everywhere. */
  private async ensureStyles() {
    if (this.seeded) return;
    const stmts: Statement[] = [];
    for (const s of DEFAULT_STYLES) {
      const id = await derivedId(`${this.userId}:style:${s.slot}`);
      const [have] = await this.db.query('select 1 from highlight_style where id = ?', [id]);
      if (have) continue;
      stmts.push(
        ...this.put('study.highlight_style', {
          id,
          name: s.name,
          color: s.color,
          meaning: null,
          sort_key: String(s.slot),
          updated_at: SEED_TIME,
          deleted_at: null,
        }),
      );
    }
    if (stmts.length) await this.write(stmts);
    this.seeded = true;
  }

  private anchorStatements(id: string, a: AnchorInput, t: string): Statement[] {
    return this.put(
      'study.anchor',
      {
        id,
        edition_id: a.editionId,
        section_id: a.sectionId,
        start_passage_id: a.start.passageId,
        start_offset: a.start.offset,
        end_passage_id: a.end.passageId,
        end_offset: a.end.offset,
        exact: a.exact,
        prefix: a.prefix,
        suffix: a.suffix,
        start_text_version: a.startVersion,
        end_text_version: a.endVersion,
        label: a.label.slice(0, 300),
        status: 'ok',
        created_at: t,
      },
      'insert',
    );
  }

  /** Write a row locally and queue it for the server. */
  private put(
    table: StudyTable,
    row: Record<string, unknown>,
    op: 'upsert' | 'insert' = 'upsert',
  ): Statement[] {
    const spec = COLUMNS[table];
    return [
      { sql: upsertSql(table), params: spec.cols.map((c) => toSql(row[c])) },
      ...this.queue(table, String(row[spec.key]), op, row),
    ];
  }

  /** Queue a change; an earlier unsent change to the same row is replaced by this one. */
  private queue(
    table: StudyTable,
    rowId: string,
    op: 'upsert' | 'insert' | 'delete',
    row: Record<string, unknown>,
  ): Statement[] {
    const sent = Object.fromEntries(SENT[table].map((c) => [c, row[c] ?? null]));
    const replace = op === 'upsert';
    return [
      ...(replace
        ? [{ sql: 'delete from outbox where tbl = ? and row_id = ?', params: [table, rowId] }]
        : []),
      {
        sql: 'insert into outbox (tbl, row_id, payload, created_at) values (?, ?, ?, ?)',
        params: [table, rowId, JSON.stringify({ op, row: sent }), now()],
      },
    ];
  }

  /** Read-then-write changes run one after another, so two quick edits cannot both read the old state. */
  private chain: Promise<unknown> = Promise.resolve();
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private patch(table: StudyTable, id: string, patch: Record<string, unknown>) {
    return this.serial(() => this.applyPatch(table, id, patch));
  }

  private async applyPatch(table: StudyTable, id: string, patch: Record<string, unknown>) {
    const [row] = await this.db.query<Row>(`select * from ${local(table)} where id = ?`, [id]);
    if (!row) return;
    await this.write(this.put(table, { ...row, ...patch, updated_at: now() }));
  }

  private async write(stmts: Statement[]) {
    await this.db.batch(stmts);
    this.store.localChange();
  }
}

/** Empty fields stored as null, the rest trimmed. */
function cleanSource(input: SourceInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of SOURCE_FIELDS) {
    const v = (input as unknown as Record<string, unknown>)[f];
    out[f] = typeof v === 'string' ? v.trim() || null : (v ?? null);
  }
  out.title = (out.title as string | null) ?? 'Untitled';
  return out;
}

/** The key after `last` in a series' order ("0001", "0002", …). */
function nextKey(last: string | null): string {
  const n = last ? Number.parseInt(last, 10) : 0;
  return String((Number.isFinite(n) ? n : 0) + 1).padStart(4, '0');
}

function upsertSql(table: StudyTable): string {
  const { key, cols } = COLUMNS[table];
  return `insert into ${local(table)} (${cols.join(', ')}) values (${cols.map(() => '?').join(', ')})
          on conflict (${key}) do update set ${cols
            .filter((c) => c !== key)
            .map((c) => `${c} = excluded.${c}`)
            .join(', ')}`;
}

function toSql(v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string' || typeof v === 'number' || v instanceof Uint8Array) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return JSON.stringify(v);
}

/** "iPad", "Mac", …: shown next to a reading position from another device. */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPad|Macintosh.*Mobile/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux|CrOS/.test(ua)) return 'Linux';
  return 'Browser';
}
