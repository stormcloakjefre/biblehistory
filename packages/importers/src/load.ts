/**
 * Write an imported edition to the database in one transaction, as the schema
 * owner (the API role cannot write the library). Re-running with the same
 * source is a no-op; a changed source is refused until re-ingestion with
 * anchor reconciliation (architecture §4.4) exists, so no highlight or
 * citation can silently point at moved text.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { CatalogueEntry } from './catalogue.ts';
import type { Fetched } from './fetch.ts';
import { store } from './storage.ts';

export const PIPELINE_VERSION = 'importers-1.1';
const BATCH = 2000;

export type LoadResult =
  | {
      status: 'loaded';
      editionId: string;
      passages: number;
      sections: number;
      pages: number;
      warnings: number;
    }
  | { status: 'unchanged'; editionId: string; markupUpdated: number };

export async function loadEdition(
  client: pg.Client | pg.PoolClient,
  entry: CatalogueEntry,
  fetched: Fetched,
  storageDir: string,
): Promise<LoadResult> {
  const original = await store(storageDir, fetched.original.bytes);
  const terms = await store(storageDir, fetched.terms.bytes);
  const { edition: ed } = fetched;

  await client.query('begin');
  try {
    const owner = (
      await client.query<{ id: string }>(
        `select id from core.app_user where role = 'owner' and disabled_at is null order by created_at limit 1`,
      )
    ).rows[0];
    if (!owner) throw new Error('no owner account yet: run create-owner first');
    const ownerId = entry.ownerPrivate ? owner.id : null;

    const existing = (
      await client.query<{ id: string; sha256: Buffer | null }>(
        `select e.id, f.sha256 from library.edition e
           left join library.source_file f on f.edition_id = e.id and f.role = 'original'
          where e.catalogue_key = $1 and e.owner_user_id is not distinct from $2
          order by f.created_at desc limit 1`,
        [entry.key, ownerId],
      )
    ).rows[0];
    if (existing) {
      await client.query('rollback');
      if (existing.sha256?.equals(original.sha256)) {
        // Editions imported before covers were kept get theirs now.
        await addCover(client, existing.id, fetched.cover, storageDir);
        const markupUpdated = await refreshMarkup(client, existing.id, fetched.edition.passages);
        return { status: 'unchanged', editionId: existing.id, markupUpdated };
      }
      throw new Error(
        `${entry.key}: the source has changed since it was imported. Re-importing changed text needs anchor reconciliation (architecture §4.4), which is not built yet.`,
      );
    }

    let workId = (
      await client.query<{ id: string }>(
        `select id from library.work where title = $1 and kind = $2 and owner_user_id is not distinct from $3 limit 1`,
        [entry.work.title, entry.work.kind, ownerId],
      )
    ).rows[0]?.id;
    if (!workId) {
      workId = (
        await client.query<{ id: string }>(
          `insert into library.work (owner_user_id, title, short_title, kind, original_language, ref_scheme, date_display)
           values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [
            ownerId,
            entry.work.title,
            entry.work.shortTitle ?? null,
            entry.work.kind,
            entry.work.originalLanguage,
            entry.work.refScheme ?? null,
            entry.work.dateDisplay ?? null,
          ],
        )
      ).rows[0]?.id as string;
    }

    const e = entry.edition;
    const r = entry.rights;
    const editionId = (
      await client.query<{ id: string }>(
        `insert into library.edition
           (work_id, owner_user_id, catalogue_key, title, abbreviation, language, edition_statement, publisher,
            publication_year, series, volume, versification, fts_config, source_url, acquired_at,
            license_status, license_name, license_url, rights_note, rights_basis, attribution_text,
            share_alike, text_locked, rights_reviewed_at, rights_reviewed_by, format, status, shelf)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::regconfig,$14,current_date,
                 $15,$16,$17,$18,$19,$20,$21,$22,now(),$23,'structured','ingesting',$24)
         returning id`,
        [
          workId,
          ownerId,
          entry.key,
          e.title,
          e.abbreviation,
          e.language,
          e.editionStatement ?? null,
          e.publisher ?? null,
          e.publicationYear ?? null,
          e.series ?? null,
          e.volume ?? null,
          e.versification ?? null,
          e.ftsConfig,
          entry.sourceUrl,
          r.status,
          r.licenseName ?? null,
          r.licenseUrl ?? null,
          r.note ?? null,
          r.basis,
          r.attribution ?? null,
          r.shareAlike ?? false,
          r.textLocked ?? false,
          owner.id,
          entry.shelf ?? null,
        ],
      )
    ).rows[0]?.id as string;

    const fileId = async (role: string, s: typeof original, f: Fetched['original']) =>
      (
        await client.query<{ id: string }>(
          `insert into library.source_file (edition_id, role, sha256, storage_key, media_type, byte_size, original_filename)
           values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [editionId, role, s.sha256, s.storageKey, f.mediaType, s.byteSize, f.filename],
        )
      ).rows[0]?.id as string;
    const originalId = await fileId('original', original, fetched.original);
    const termsId = await fileId('terms_snapshot', terms, fetched.terms);
    await addCover(client, editionId, fetched.cover, storageDir);
    await client.query('update library.edition set terms_file_id = $2 where id = $1', [
      editionId,
      termsId,
    ]);

    const runId = (
      await client.query<{ id: string }>(
        `insert into library.ingestion_run (edition_id, pipeline_version) values ($1,$2) returning id`,
        [editionId, PIPELINE_VERSION],
      )
    ).rows[0]?.id as string;

    if (ed.pages.length > 0) {
      await client.query(
        `insert into library.page (edition_id, page_index, page_label, source_file_id, text_origin)
         select $1, i - 1, label, $3, $4 from unnest($2::text[]) with ordinality as t(label, i)`,
        [editionId, ed.pages, originalId, entry.format === 'archive-pdf' ? 'ocr' : 'born_digital'],
      );
    }

    const sectionIds = new Map<string, string>();
    for (const s of ed.sections) sectionIds.set(s.key, randomUUID());
    for (let i = 0; i < ed.sections.length; i += BATCH) {
      const chunk = ed.sections.slice(i, i + BATCH);
      await client.query(
        `insert into library.section (id, edition_id, parent_id, seq, kind, label, title, canon_ref)
         select id, $1, parent, seq, kind, label, title, canon from unnest($2::uuid[], $3::uuid[], $4::int[], $5::text[], $6::text[], $7::text[], $8::text[])
           as t(id, parent, seq, kind, label, title, canon)`,
        [
          editionId,
          chunk.map((s) => sectionIds.get(s.key)),
          chunk.map((s) => (s.parentKey ? (sectionIds.get(s.parentKey) ?? null) : null)),
          chunk.map((_, j) => i + j + 1),
          chunk.map((s) => s.kind),
          chunk.map((s) => s.label),
          chunk.map((s) => s.title),
          chunk.map((s) => s.canonRef),
        ],
      );
    }

    for (let i = 0; i < ed.passages.length; i += BATCH) {
      const chunk = ed.passages.slice(i, i + BATCH);
      await client.query(
        `insert into library.passage (edition_id, section_id, seq, passage_key, kind, text, markup, page_start, page_end,
                                      page_breaks, canon_ref, canon_range, fts_config)
         select $1, section, seq, key, kind, text, markup, ps, pe, pb, canon,
                case when lo is null then null else int4range(lo, hi, '[]') end, $13::regconfig
           from unnest($2::uuid[], $3::int[], $4::text[], $5::text[], $6::text[], $7::jsonb[], $8::int[], $9::int[],
                       $10::jsonb[], $11::text[], $12::int[], $14::int[])
             as t(section, seq, key, kind, text, markup, ps, pe, pb, canon, lo, hi)`,
        [
          editionId,
          chunk.map((p) => (p.sectionKey ? (sectionIds.get(p.sectionKey) ?? null) : null)),
          chunk.map((_, j) => i + j + 1),
          chunk.map((p) => p.key),
          chunk.map((p) => p.kind),
          chunk.map((p) => p.text),
          chunk.map((p) => JSON.stringify(p.markup)),
          chunk.map((p) => p.pageStart),
          chunk.map((p) => p.pageEnd),
          chunk.map((p) => JSON.stringify(p.pageBreaks)),
          chunk.map((p) => p.canonRef),
          chunk.map((p) => p.canon?.[0] ?? null),
          e.ftsConfig,
          chunk.map((p) => p.canon?.[1] ?? null),
        ],
      );
    }

    const metrics = {
      pages: ed.pages.length,
      sections: ed.sections.length,
      passages: ed.passages.length,
      warnings: ed.warnings.length,
    };
    await client.query(
      `update library.ingestion_run set status = 'succeeded', finished_at = now(), resulting_text_version = 1,
              metrics = $2, log = $3 where id = $1`,
      [runId, metrics, ed.warnings.join('\n') || null],
    );
    await client.query(
      `update library.edition set status = 'ready', updated_at = now() where id = $1`,
      [editionId],
    );
    await client.query('commit');
    return { status: 'loaded', editionId, ...metrics };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  }
}

/**
 * When a newer importer reads more from the same source (Strong's numbers,
 * say), passages whose text is unchanged get its markup. The text is not
 * touched, so nothing anchored to it moves. Returns how many changed.
 */
async function refreshMarkup(
  client: pg.Client | pg.PoolClient,
  editionId: string,
  passages: Fetched['edition']['passages'],
): Promise<number> {
  let changed = 0;
  for (let i = 0; i < passages.length; i += BATCH) {
    const chunk = passages.slice(i, i + BATCH);
    const r = await client.query(
      `update library.passage p set markup = t.markup
         from unnest($2::text[], $3::text[], $4::jsonb[]) as t(key, text, markup)
        where p.edition_id = $1 and p.passage_key = t.key and p.text = t.text
          and p.markup is distinct from t.markup`,
      [
        editionId,
        chunk.map((p) => p.key),
        chunk.map((p) => p.text),
        chunk.map((p) => JSON.stringify(p.markup)),
      ],
    );
    changed += r.rowCount ?? 0;
  }
  return changed;
}

/** Keeps the source's cover picture with the edition (once; it never changes). */
async function addCover(
  client: pg.Client | pg.PoolClient,
  editionId: string,
  cover: Fetched['cover'],
  storageDir: string,
) {
  if (!cover) return;
  const s = await store(storageDir, cover.bytes);
  await client.query(
    `insert into library.source_file (edition_id, role, sha256, storage_key, media_type, byte_size, original_filename)
     select $1, 'cover', $2, $3, $4, $5, $6
      where not exists (select 1 from library.source_file where edition_id = $1 and role = 'cover')`,
    [editionId, s.sha256, s.storageKey, cover.mediaType, s.byteSize, cover.filename],
  );
}

/**
 * Brings the catalogue's arrangement (title, shelf, series, volume, author) onto the
 * editions already imported, without downloading anything. Run on every
 * import, so a renamed book or a new shelf shows at once.
 */
export async function syncArrangement(client: pg.Client, entries: CatalogueEntry[]) {
  let changed = 0;
  for (const e of entries) {
    const r = await client.query(
      `update library.edition
          set title = $2, shelf = $3, series = $4, volume = $5,
              csl = case when $6::text is null or csl->'author' is not null then csl
                         else coalesce(csl, '{}') || jsonb_build_object(
                                'author', jsonb_build_array(jsonb_build_object('literal', $6::text)))
                    end
        where catalogue_key = $1
          and ((title, shelf, series, volume) is distinct from ($2, $3, $4, $5)
               or ($6::text is not null and csl->'author' is null))`,
      [
        e.key,
        e.edition.title,
        e.shelf ?? null,
        e.edition.series ?? null,
        e.edition.volume ?? null,
        e.author ?? null,
      ],
    );
    changed += r.rowCount ?? 0;
  }
  return changed;
}
