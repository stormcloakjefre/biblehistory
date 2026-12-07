/**
 * Pushing the reading layer (milestone 1.4): anchors, highlights, highlight
 * styles, bookmarks, tags, taggings and reading positions; and projects such
 * as sermon series with the documents in them (1.5c).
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

/** A document's place in a project (this layer places documents only). */
export const ProjectItemRow = z.object({
  id: z.uuid(),
  project_id: z.uuid(),
  document_id: z.uuid(),
  sort_key: text(40).min(1),
  updated_at: ts,
  deleted_at: tsOrNull,
});

export const StudyMutation = z.discriminatedUnion('table', [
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
      // Foreign keys ignore row-level security: check both are this user's.
      const done = await sql<{ id: string }>`
        insert into writing.project_item as i
               (id, user_id, project_id, document_id, sort_key, role, updated_at, deleted_at)
        select ${r.id}, ${userId}, ${r.project_id}, ${r.document_id}, ${r.sort_key},
               'manuscript', least(${r.updated_at}::timestamptz, now()), ${r.deleted_at}
         where exists (select 1 from writing.project where id = ${r.project_id})
           and exists (select 1 from writing.document where id = ${r.document_id})
        on conflict (id) do update
           set sort_key = excluded.sort_key, updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at
         where i.updated_at <= excluded.updated_at
           and i.project_id = excluded.project_id and i.document_id = excluded.document_id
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
