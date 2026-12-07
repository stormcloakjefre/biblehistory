/**
 * Pushing the reading layer (milestone 1.4): anchors, highlights, highlight
 * styles, bookmarks, tags, taggings and reading positions; and projects such
 * as sermon series with the documents in them (1.5c); citations and the
 * writer's own sources outside the library (2.1).
 *
 *   - Anchors are written once and never change. The database checks that
 *     the anchor's text matches the source (study.anchor_guard), and flags an
 *     anchor made against an older text version for review.
 *   - Everything else that changes carries updated_at and the newer change
 *     wins; a device clock ahead of the server is capped at the server's now.
 *     A losing change gets the server's row back ('stale').
 *   - Taggings are added or removed, nothing else.
 *
 * Row-level security scopes every statement to the signed-in user, and the
 * user id written is always the session's, never one from the request.
 */
import { sql, type Tx } from '@rlw/db';
import { z } from 'zod';

const ts = z.iso.datetime({ offset: true });
const tsOrNull = ts.nullable().default(null);
const text = (max: number) => z.string().max(max);

export const AnchorRow = z.object({
  id: z.uuid(),
  edition_id: z.uuid(),
  section_id: z.uuid().nullable().default(null),
  start_passage_id: z.uuid(),
  start_offset: z.number().int().min(0),
  end_passage_id: z.uuid(),
  end_offset: z.number().int().min(0),
  exact: text(20_000),
  prefix: text(200).default(''),
  suffix: text(200).default(''),
  start_text_version: z.number().int().min(1),
  end_text_version: z.number().int().min(1),
  label: text(300).default(''),
});

export const HighlightRow = z.object({
  id: z.uuid(),
  anchor_id: z.uuid(),
  style_id: z.uuid().nullable().default(null),
  comment: text(5000).nullable().default(null),
  updated_at: ts,
  deleted_at: tsOrNull,
});

export const HighlightStyleRow = z.object({
  id: z.uuid(),
  name: text(60).min(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  meaning: text(300).nullable().default(null),
  sort_key: text(20).default('m'),
  updated_at: ts,
  deleted_at: tsOrNull,
});

export const BookmarkRow = z.object({
  id: z.uuid(),
  anchor_id: z.uuid(),
  kind: z.enum(['passage', 'resume']).default('passage'),
  title: text(300).nullable().default(null),
  note: text(5000).nullable().default(null),
  updated_at: ts,
  deleted_at: tsOrNull,
});

export const TagRow = z.object({
  id: z.uuid(),
  name: text(80).min(1),
  parent_id: z.uuid().nullable().default(null),
  updated_at: ts,
  deleted_at: tsOrNull,
});

export const TaggingRow = z
  .object({
    id: z.uuid(),
    tag_id: z.uuid(),
    highlight_id: z.uuid().nullable().default(null),
    bookmark_id: z.uuid().nullable().default(null),
  })
  .refine((r) => (r.highlight_id === null) !== (r.bookmark_id === null), {
    message: 'a tagging names one highlight or one bookmark',
  });

export const ReadingPositionRow = z.object({
  edition_id: z.uuid(),
  section_id: z.uuid().nullable().default(null),
  passage_id: z.uuid(),
  char_offset: z.number().int().min(0).default(0),
  device_label: text(100).nullable().default(null),
  updated_at: ts,
});

export const ProjectRow = z.object({
  id: z.uuid(),
  title: text(300),
  description: text(5000).nullable().default(null),
  kind: z.enum(['general', 'sermon_series', 'book', 'article_series', 'study']),
  status: z.enum(['idea', 'researching', 'drafting', 'revising', 'complete', 'archived']),
  updated_at: ts,
  deleted_at: tsOrNull,
});

/**
 * An entry in a project's outline (2.3): a document, a bookmark, a highlight
 * or an edition, or a section heading of its own (label only). Entries nest
 * under a parent entry of the same project; `role` puts them in the
 * manuscript or among the research.
 */
export const ProjectItemRow = z
  .object({
    id: z.uuid(),
    project_id: z.uuid(),
    parent_item_id: z.uuid().nullable().default(null),
    role: z.enum(['manuscript', 'research', 'reference']).default('manuscript'),
    label: text(300).nullable().default(null),
    document_id: z.uuid().nullable().default(null),
    bookmark_id: z.uuid().nullable().default(null),
    highlight_id: z.uuid().nullable().default(null),
    edition_id: z.uuid().nullable().default(null),
    sort_key: text(40).min(1),
    updated_at: ts,
    deleted_at: tsOrNull,
  })
  .refine(
    (r) =>
      [r.document_id, r.bookmark_id, r.highlight_id, r.edition_id].filter((x) => x !== null)
        .length <= 1,
    { message: 'an outline entry points at one thing at most' },
  )
  .refine(
    (r) =>
      r.document_id ?? r.bookmark_id ?? r.highlight_id ?? r.edition_id ?? (r.label ?? '').trim(),
    { message: 'a section heading needs a label' },
  )
  .refine((r) => r.parent_item_id !== r.id, { message: 'an entry cannot contain itself' });

const opt = (max: number) => text(max).nullable().default(null);

/** A source outside the library, as the writer described it (2.1). */
export const SourceRow = z.object({
  id: z.uuid(),
  kind: z.enum(['book', 'chapter', 'article', 'web', 'sermon', 'lecture', 'thesis', 'other']),
  title: text(500).min(1),
  author: opt(1000),
  editor: opt(1000),
  translator: opt(1000),
  container_title: opt(500),
  publisher: opt(300),
  place: opt(300),
  issued: opt(60),
  edition: opt(60),
  volume: opt(60),
  issue: opt(60),
  pages: opt(60),
  url: opt(2000),
  accessed: z.iso.date().nullable().default(null),
  doi: opt(200),
  isbn: opt(40),
  note: opt(5000),
  updated_at: ts,
  deleted_at: tsOrNull,
});

/**
 * A citation of a library passage (anchor_id) or of a source (source_id).
 * What it points at is fixed when it is made; the rest may change.
 */
export const CitationRow = z
  .object({
    id: z.uuid(),
    anchor_id: z.uuid().nullable().default(null),
    source_id: z.uuid().nullable().default(null),
    kind: z.enum(['quotation', 'paraphrase', 'reference']),
    quoted_text: opt(20_000),
    lead_in: opt(60),
    comment: opt(300),
    locator: opt(100),
    /**
     * What the writer asks for: 'verified' (checked against the source) or
     * 'unverified'. The server decides and records the check (migration 0011).
     */
    verification: z.enum(['unverified', 'needs_verification', 'verified']).default('unverified'),
    updated_at: ts,
    deleted_at: tsOrNull,
  })
  .refine((r) => (r.anchor_id === null) !== (r.source_id === null), {
    message: 'a citation points at one library passage or one source',
  })
  .refine((r) => r.kind !== 'quotation' || (r.quoted_text ?? '') !== '', {
    message: 'a quotation keeps the quoted text',
  });

export const StudyMutation = z.discriminatedUnion('table', [
  z.object({ table: z.literal('writing.source'), op: z.literal('upsert'), row: SourceRow }),
  z.object({ table: z.literal('writing.citation'), op: z.literal('upsert'), row: CitationRow }),
  z.object({ table: z.literal('writing.project'), op: z.literal('upsert'), row: ProjectRow }),
  z.object({
    table: z.literal('writing.project_item'),
    op: z.literal('upsert'),
    row: ProjectItemRow,
  }),
  z.object({ table: z.literal('study.anchor'), op: z.literal('insert'), row: AnchorRow }),
  z.object({ table: z.literal('study.highlight'), op: z.literal('upsert'), row: HighlightRow }),
  z.object({
    table: z.literal('study.highlight_style'),
    op: z.literal('upsert'),
    row: HighlightStyleRow,
  }),
  z.object({ table: z.literal('study.bookmark'), op: z.literal('upsert'), row: BookmarkRow }),
  z.object({ table: z.literal('study.tag'), op: z.literal('upsert'), row: TagRow }),
  z.object({
    table: z.literal('study.tagging'),
    op: z.enum(['insert', 'delete']),
    row: TaggingRow,
  }),
  z.object({
    table: z.literal('study.reading_position'),
    op: z.literal('upsert'),
    row: ReadingPositionRow,
  }),
]);
export type StudyMutation = z.infer<typeof StudyMutation>;

export type StudyResult =
  | { status: 'applied' }
  | { status: 'stale'; row: Record<string, unknown> }
  | { status: 'rejected'; error: string };

const applied = { status: 'applied' } as const;
const notPermitted = { status: 'rejected', error: 'not_permitted' } as const;

/** The server's current row, sent back when a device's change lost. */
async function current(tx: Tx, table: string, key: string, id: string): Promise<StudyResult> {
  const found = await sql<{ row: Record<string, unknown> }>`
    select to_jsonb(t) as row from ${sql.table(table)} t
     where ${sql.ref(`t.${key}`)} = ${id}`.execute(tx);
  const row = found.rows[0]?.row;
  return row ? { status: 'stale', row } : notPermitted;
}

export async function applyStudyMutation(
  tx: Tx,
  userId: string,
  m: StudyMutation,
): Promise<StudyResult> {
  switch (m.table) {
    case 'writing.source': {
      const r = m.row;
      const done = await sql<{ id: string }>`
        insert into writing.source as s
               (id, user_id, kind, title, author, editor, translator, container_title,
                publisher, place, issued, edition, volume, issue, pages, url, accessed, doi,
                isbn, note, updated_at, deleted_at)
        values (${r.id}, ${userId}, ${r.kind}, ${r.title}, ${r.author}, ${r.editor},
                ${r.translator}, ${r.container_title}, ${r.publisher}, ${r.place}, ${r.issued},
                ${r.edition}, ${r.volume}, ${r.issue}, ${r.pages}, ${r.url}, ${r.accessed},
                ${r.doi}, ${r.isbn}, ${r.note}, least(${r.updated_at}::timestamptz, now()),
                ${r.deleted_at})
        on conflict (id) do update
           set kind = excluded.kind, title = excluded.title, author = excluded.author,
               editor = excluded.editor, translator = excluded.translator,
               container_title = excluded.container_title, publisher = excluded.publisher,
               place = excluded.place, issued = excluded.issued, edition = excluded.edition,
               volume = excluded.volume, issue = excluded.issue, pages = excluded.pages,
               url = excluded.url, accessed = excluded.accessed, doi = excluded.doi,
               isbn = excluded.isbn, note = excluded.note, updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at
         where s.updated_at <= excluded.updated_at
        returning id`.execute(tx);
      return done.rows.length > 0 ? applied : current(tx, m.table, 'id', r.id);
    }

    case 'writing.citation': {
      const r = m.row;
      // Foreign keys ignore row-level security: the anchor or source must be this user's.
      // A library quotation keeps the anchored text itself, never a typed copy.
      const done = await sql<{ id: string }>`
        insert into writing.citation as c
               (id, user_id, anchor_id, source_id, kind, quoted_text, lead_in, comment,
                locator, verification, updated_at, deleted_at)
        select ${r.id}, ${userId}, ${r.anchor_id}, ${r.source_id}, ${r.kind},
               case when ${r.kind} = 'quotation'
                    then coalesce((select exact from study.anchor where id = ${r.anchor_id}),
                                  ${r.quoted_text})
               end,
               ${r.lead_in}, ${r.comment}, ${r.locator},
               case when ${r.anchor_id}::uuid is not null and exists (
                      select 1 from study.anchor a
                        join library.passage p on p.id in (a.start_passage_id, a.end_passage_id)
                       where a.id = ${r.anchor_id} and p.text_status = 'ocr_unreviewed')
                    then 'needs_verification' else 'unverified' end,
               least(${r.updated_at}::timestamptz, now()), ${r.deleted_at}
         where (${r.anchor_id}::uuid is null
                or exists (select 1 from study.anchor where id = ${r.anchor_id}))
           and (${r.source_id}::uuid is null
                or exists (select 1 from writing.source where id = ${r.source_id}))
        on conflict (id) do update
           set kind = excluded.kind, quoted_text = coalesce(excluded.quoted_text, c.quoted_text),
               lead_in = excluded.lead_in, comment = excluded.comment,
               locator = excluded.locator, updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at
         where c.updated_at <= excluded.updated_at
           and c.anchor_id is not distinct from excluded.anchor_id
           and c.source_id is not distinct from excluded.source_id
        returning id, (xmax = 0) as inserted`.execute(tx);
      if (done.rows.length === 0) return current(tx, m.table, 'id', r.id);
      // A body may have reached the server before this citation did (2.4).
      if ((done.rows[0] as { inserted?: boolean }).inserted)
        await sql`select writing.reindex_mentions(${r.id})`.execute(tx);
      // The check: only the server sets verified, from the source as it is now.
      // A library passage whose words have changed cannot be marked checked;
      // a checked source citation whose words or place changed needs checking again.
      await sql`
        update writing.citation c
           set verification = case
                 when ${r.verification} = 'verified'
                   then case when x.h is null then 'needs_verification' else 'verified' end
                 when ${r.verification} = 'unverified' and c.verification = 'verified'
                   then 'unverified'
                 when c.verification = 'verified' and x.h is distinct from c.verified_against_hash
                   then 'needs_verification'
                 else c.verification
               end,
               verified_at = case when ${r.verification} = 'verified' and x.h is not null
                                  then now() else c.verified_at end,
               verified_against_hash = case when ${r.verification} = 'verified' and x.h is not null
                                            then x.h else c.verified_against_hash end
          from (select writing.citation_check_hash(c2) as h
                  from writing.citation c2 where c2.id = ${r.id}) x
         where c.id = ${r.id}`.execute(tx);
      return applied;
    }

    case 'writing.project': {
      const r = m.row;
      const done = await sql<{ id: string }>`
        insert into writing.project as p
               (id, user_id, title, description, kind, status, updated_at, deleted_at)
        values (${r.id}, ${userId}, ${r.title}, ${r.description}, ${r.kind}, ${r.status},
                least(${r.updated_at}::timestamptz, now()), ${r.deleted_at})
        on conflict (id) do update
           set title = excluded.title, description = excluded.description,
               kind = excluded.kind, status = excluded.status,
               updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
         where p.updated_at <= excluded.updated_at
        returning id`.execute(tx);
      return done.rows.length > 0 ? applied : current(tx, m.table, 'id', r.id);
    }

    case 'writing.project_item': {
      const r = m.row;
      // Foreign keys ignore row-level security: everything named must be this
      // user's (or, for an edition, readable), and a parent must be in the same project.
      const done = await sql<{ id: string }>`
        insert into writing.project_item as i
               (id, user_id, project_id, parent_item_id, role, label, document_id, bookmark_id,
                highlight_id, edition_id, sort_key, updated_at, deleted_at)
        select ${r.id}, ${userId}, ${r.project_id}, ${r.parent_item_id}, ${r.role}, ${r.label},
               ${r.document_id}, ${r.bookmark_id}, ${r.highlight_id}, ${r.edition_id},
               ${r.sort_key}, least(${r.updated_at}::timestamptz, now()), ${r.deleted_at}
         where exists (select 1 from writing.project where id = ${r.project_id})
           and (${r.parent_item_id}::uuid is null or exists (
                 select 1 from writing.project_item
                  where id = ${r.parent_item_id} and project_id = ${r.project_id}))
           and (${r.document_id}::uuid is null
                or exists (select 1 from writing.document where id = ${r.document_id}))
           and (${r.bookmark_id}::uuid is null
                or exists (select 1 from study.bookmark where id = ${r.bookmark_id}))
           and (${r.highlight_id}::uuid is null
                or exists (select 1 from study.highlight where id = ${r.highlight_id}))
           and (${r.edition_id}::uuid is null
                or exists (select 1 from library.edition where id = ${r.edition_id}))
        on conflict (id) do update
           set parent_item_id = excluded.parent_item_id, role = excluded.role,
               label = excluded.label, sort_key = excluded.sort_key,
               updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
         where i.updated_at <= excluded.updated_at
           and i.project_id = excluded.project_id
           and i.document_id is not distinct from excluded.document_id
           and i.bookmark_id is not distinct from excluded.bookmark_id
           and i.highlight_id is not distinct from excluded.highlight_id
           and i.edition_id is not distinct from excluded.edition_id
        returning id`.execute(tx);
      if (done.rows.length > 0) return applied;
      return current(tx, m.table, 'id', r.id);
    }

    case 'study.anchor': {
      const r = m.row;
      // Only an edition this user may read (the library's own row-level security).
      const done = await sql<{ id: string }>`
        insert into study.anchor
               (id, user_id, edition_id, section_id, start_passage_id, start_offset,
                end_passage_id, end_offset, exact, prefix, suffix,
                start_text_version, end_text_version, label)
        select ${r.id}, ${userId}, ${r.edition_id}, ${r.section_id}, ${r.start_passage_id},
               ${r.start_offset}, ${r.end_passage_id}, ${r.end_offset}, ${r.exact}, ${r.prefix},
               ${r.suffix}, ${r.start_text_version}, ${r.end_text_version}, ${r.label}
         where exists (select 1 from library.edition where id = ${r.edition_id})
        on conflict (id) do nothing
        returning id`.execute(tx);
      if (done.rows.length > 0) return applied;
      // Already there (a retried push) is fine; anything else was refused.
      const mine = await sql`select 1 from study.anchor where id = ${r.id}`.execute(tx);
      return mine.rows.length > 0 ? applied : notPermitted;
    }

    case 'study.highlight': {
      const r = m.row;
      const done = await sql<{ id: string }>`
        insert into study.highlight as h
               (id, user_id, anchor_id, style_id, comment, updated_at, deleted_at)
        values (${r.id}, ${userId}, ${r.anchor_id}, ${r.style_id}, ${r.comment},
                least(${r.updated_at}::timestamptz, now()), ${r.deleted_at})
        on conflict (id) do update
           set style_id = excluded.style_id, comment = excluded.comment,
               updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
         where h.updated_at <= excluded.updated_at and h.anchor_id = excluded.anchor_id
        returning id`.execute(tx);
      return done.rows.length > 0 ? applied : current(tx, m.table, 'id', r.id);
    }

    case 'study.highlight_style': {
      const r = m.row;
      const done = await sql<{ id: string }>`
        insert into study.highlight_style as s
               (id, user_id, name, color, meaning, sort_key, updated_at, deleted_at)
        values (${r.id}, ${userId}, ${r.name}, ${r.color}, ${r.meaning}, ${r.sort_key},
                least(${r.updated_at}::timestamptz, now()), ${r.deleted_at})
        on conflict (id) do update
           set name = excluded.name, color = excluded.color, meaning = excluded.meaning,
               sort_key = excluded.sort_key, updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at
         where s.updated_at <= excluded.updated_at
        returning id`.execute(tx);
      return done.rows.length > 0 ? applied : current(tx, m.table, 'id', r.id);
    }

    case 'study.bookmark': {
      const r = m.row;
      const done = await sql<{ id: string }>`
        insert into study.bookmark as b
               (id, user_id, anchor_id, kind, title, note, updated_at, deleted_at)
        values (${r.id}, ${userId}, ${r.anchor_id}, ${r.kind}, ${r.title}, ${r.note},
                least(${r.updated_at}::timestamptz, now()), ${r.deleted_at})
        on conflict (id) do update
           set kind = excluded.kind, title = excluded.title, note = excluded.note,
               updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
         where b.updated_at <= excluded.updated_at and b.anchor_id = excluded.anchor_id
        returning id`.execute(tx);
      return done.rows.length > 0 ? applied : current(tx, m.table, 'id', r.id);
    }

    case 'study.tag': {
      const r = m.row;
      const done = await sql<{ id: string }>`
        insert into study.tag as t (id, user_id, name, parent_id, updated_at, deleted_at)
        values (${r.id}, ${userId}, ${r.name}, ${r.parent_id},
                least(${r.updated_at}::timestamptz, now()), ${r.deleted_at})
        on conflict (id) do update
           set name = excluded.name, parent_id = excluded.parent_id,
               updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
         where t.updated_at <= excluded.updated_at
        returning id`.execute(tx);
      return done.rows.length > 0 ? applied : current(tx, m.table, 'id', r.id);
    }

    case 'study.tagging': {
      const r = m.row;
      if (m.op === 'delete') {
        await sql`delete from study.tagging where id = ${r.id}`.execute(tx);
        return applied;
      }
      await sql`
        insert into study.tagging (id, user_id, tag_id, highlight_id, bookmark_id)
        values (${r.id}, ${userId}, ${r.tag_id}, ${r.highlight_id}, ${r.bookmark_id})
        on conflict do nothing`.execute(tx);
      return applied;
    }

    case 'study.reading_position': {
      const r = m.row;
      const done = await sql<{ edition_id: string }>`
        insert into study.reading_position as p
               (user_id, edition_id, section_id, passage_id, char_offset, device_label, updated_at)
        select ${userId}, ${r.edition_id}, ${r.section_id}, ${r.passage_id}, ${r.char_offset},
               ${r.device_label}, least(${r.updated_at}::timestamptz, now())
         where exists (select 1 from library.edition where id = ${r.edition_id})
        on conflict (user_id, edition_id) do update
           set section_id = excluded.section_id, passage_id = excluded.passage_id,
               char_offset = excluded.char_offset, device_label = excluded.device_label,
               updated_at = excluded.updated_at
         where p.updated_at <= excluded.updated_at
        returning edition_id`.execute(tx);
      if (done.rows.length > 0) return applied;
      return current(tx, m.table, 'edition_id', r.edition_id);
    }
  }
}
