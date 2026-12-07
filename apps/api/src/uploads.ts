/**
 * Personal uploads (architecture §4.6): a user's own books and papers on a
 * private shelf.
 *
 *   POST   /api/uploads?filename=…&rights=…   the file as the body
 *          (application/octet-stream); rights declared with it
 *   GET    /api/uploads                       the shelf, and the quota
 *   PATCH  /api/uploads/:id                   title, author, kind, exclude from AI
 *   DELETE /api/uploads/:id                   the upload, and your marks on it
 *   GET    /api/uploads/:id/original          the file as uploaded
 *   POST   /api/uploads/:id/reread            read it again (3.4): the stored file, or a new copy as the body
 *
 * The file is stored (content-addressed, as every original), registered as a
 * private edition, and read in the background: GET shows it as "ingesting"
 * until its text is in, then "ready" (or "failed", with the reason). Once
 * ready it opens in the reader like any other edition.
 *
 * Everything runs as the app role inside withUser, so row-level security
 * (migration 0009) is what allows the writes, and the database checks the
 * storage quota.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Db, sql, type Tx, withUser } from '@rlw/db';
import {
  buildOcrEdition,
  type ImportedEdition,
  NeedsOcr,
  type OcrResult,
  parseUpload,
  sniffFormat,
  store,
  UploadError,
  type UploadFormat,
} from '@rlw/importers';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mergeText } from './reread.ts';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export const UPLOAD_PIPELINE = 'uploads-1';
/** The largest single file accepted. The quota limits the total. */
export const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;
const BATCH = 2000;

const KINDS = [
  'theology',
  'commentary',
  'patristic',
  'history',
  'liturgy',
  'reference',
  'other',
] as const;

const UploadQuery = z
  .object({
    filename: z.string().trim().min(1).max(300),
    title: z.string().trim().max(500).optional(),
    author: z.string().trim().max(300).optional(),
    kind: z.enum(KINDS).default('other'),
    language: z.enum(['en', 'other']).default('en'),
    rights: z.enum(['personal_copy', 'public_domain', 'open_license']),
    basis: z.string().trim().max(1000).optional(),
    license_name: z.string().trim().max(100).optional(),
    license_url: z.url().max(500).optional(),
    attribution: z.string().trim().max(1000).optional(),
    exclude_ai: z.enum(['true', 'false']).default('false'),
  })
  .superRefine((q, ctx) => {
    if (q.rights === 'public_domain' && !q.basis)
      ctx.addIssue({ code: 'custom', path: ['basis'], message: 'say why it is public domain' });
    if (q.rights === 'open_license' && !(q.license_name && q.license_url && q.attribution))
      ctx.addIssue({
        code: 'custom',
        path: ['license_name'],
        message: 'an open licence needs its name, a link and the credit line',
      });
  });

const UploadPatch = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  author: z.string().trim().max(300).nullable().optional(),
  kind: z.enum(KINDS).optional(),
  exclude_from_ai: z.boolean().optional(),
});

const PERSONAL_BASIS = "The uploader's own copy, for private study.";

const FORMAT_MEDIA: Record<UploadFormat, string> = {
  pdf_text: 'application/pdf',
  epub: 'application/epub+zip',
  html: 'text/html',
  text: 'text/plain',
};

/** Background reads in progress in this process, by edition id. */
export const ingesting = new Map<string, Promise<void>>();

/** How well a book was read (the quality view, 3.4). */
export interface Quality {
  pages: number;
  pages_without_text: number;
  unchecked: number;
  low_confidence: number;
  corrected: number;
  checked: number;
  with_positions: number;
  confidence: number | null;
  marks_need_review: number;
  last_read: { at: string; metrics: Record<string, unknown>; warnings: string | null } | null;
  last_failure: string | null;
}

/** Below this, recognised text is marked as uncertain in the reader (3.2). */
export const LOW_CONFIDENCE = 0.9;

export function registerUploads(
  app: FastifyInstance,
  db: Db,
  requireUser: Guard,
  storageDir: string | null,
) {
  const uid = (req: FastifyRequest) => req.userId as string;
  const editionId = (req: FastifyRequest) => z.uuid().parse((req.params as { id: string }).id);

  // Scans the ingestion worker has read are turned into passages here.
  if (storageDir) {
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      finishOcr(db, storageDir, app.log)
        .catch((err) => app.log.error({ err }, 'finishing scans failed'))
        .finally(() => {
          busy = false;
        });
    }, 5000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES },
    (_req, body, done) => done(null, body),
  );

  /** Read a stored original into an edition's text (in the background). */
  const ingest = (
    userId: string,
    id: string,
    bytes: Uint8Array,
    format: UploadFormat,
    useFileDetails = false,
    /** Reading a book that already has text again (3.4): it stays readable meanwhile. */
    again = false,
  ) => {
    const job = (async () => {
      try {
        const parsed = await parseUpload(bytes, format);
        await withUser(db, userId, async (tx) => {
          // Another reader (a second server process, or a retry after a
          // restart) may have finished first: the row lock decides.
          if (again) {
            const run = await sql`select 1 from library.ingestion_run
                                   where edition_id = ${id} and status = 'running' for update`.execute(
              tx,
            );
            if (run.rows.length === 0) return;
          } else {
            const state = await sql<{ status: string }>`
              select status from library.edition where id = ${id} for update`.execute(tx);
            if (state.rows[0]?.status !== 'ingesting') return;
          }
          await writeText(tx, id, parsed);
          // No title given: the file's own title and author, when it has them.
          if (useFileDetails && parsed.title) await setTitle(tx, id, parsed.title.slice(0, 500));
          if (useFileDetails && parsed.author) await setAuthor(tx, id, parsed.author.slice(0, 300));
        });
      } catch (err) {
        if (!again && (await isReady(db, userId, id))) return;
        if (err instanceof NeedsOcr) {
          // A scan: the ingestion worker reads it with text recognition (3.2).
          await withUser(db, userId, async (tx) => {
            await sql`update library.edition set format = 'pdf_scanned', updated_at = now()
                       where id = ${id}`.execute(tx);
            await sql`update library.ingestion_run set status = 'queued', started_at = now()
                       where edition_id = ${id} and status = 'running'`.execute(tx);
          });
          return;
        }
        const message = err instanceof UploadError ? err.message : 'The file could not be read.';
        if (!(err instanceof UploadError)) app.log.error({ err, edition: id }, 'upload failed');
        await withUser(db, userId, async (tx) => {
          await sql`update library.ingestion_run set status = 'failed', finished_at = now(),
                           log = ${message} where edition_id = ${id} and status = 'running'`.execute(
            tx,
          );
          // A book read again keeps the text it had.
          if (!again)
            await sql`update library.edition set status = 'failed', updated_at = now()
                       where id = ${id}`.execute(tx);
        }).catch((e) => app.log.error({ err: e }, 'could not record a failed upload'));
      } finally {
        ingesting.delete(id);
      }
    })();
    ingesting.set(id, job);
    return job;
  };

  app.post(
    '/api/uploads',
    { preHandler: requireUser, bodyLimit: MAX_UPLOAD_BYTES },
    async (req, reply) => {
      if (!storageDir) return reply.code(503).send({ error: 'uploads_not_configured' });
      const q = UploadQuery.parse(req.query);
      const body = req.body;
      if (!(body instanceof Buffer) || body.byteLength === 0)
        return reply.code(400).send({ error: 'empty_file' });
      const bytes = new Uint8Array(body);
      const format = sniffFormat(bytes, q.filename);
      if (!format)
        return reply.code(415).send({
          error: 'unsupported_format',
          message: /\.docx?$/i.test(q.filename)
            ? 'Word files are your own writing: import them under Writing → Import…'
            : 'Upload a PDF (scanned or not), EPUB, HTML or plain text file.',
        });
      const userId = uid(req);
      const sha = createHash('sha256').update(bytes).digest();

      const result = await withUser(db, userId, async (tx) => {
        const dup = await sql<{ id: string }>`
          select e.id from library.edition e
            join library.source_file f on f.edition_id = e.id and f.role = 'original'
           where e.owner_user_id = ${userId} and e.uploaded_by_user and f.sha256 = ${sha}
           limit 1`.execute(tx);
        if (dup.rows[0]) return { duplicate: dup.rows[0].id };
        const usage = await quota(tx, userId);
        if (usage.used + bytes.byteLength > usage.quota) return { overQuota: usage };

        const stored = await store(storageDir, bytes);
        const title = q.title || q.filename.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
        const work = await sql<{ id: string }>`
          insert into library.work (owner_user_id, title, kind)
          values (${userId}, ${title}, ${q.kind}) returning id`.execute(tx);
        const rights =
          q.rights === 'personal_copy'
            ? { basis: PERSONAL_BASIS, name: null, url: null, attribution: null }
            : q.rights === 'public_domain'
              ? { basis: q.basis as string, name: null, url: null, attribution: null }
              : {
                  basis: q.basis || `Licensed under ${q.license_name}`,
                  name: q.license_name as string,
                  url: q.license_url as string,
                  attribution: q.attribution as string,
                };
        const csl = {
          type: 'book',
          title,
          ...(q.author ? { author: [{ literal: q.author }] } : {}),
        };
        const edition = await sql<{ id: string }>`
          insert into library.edition
            (work_id, owner_user_id, uploaded_by_user, title, language, fts_config, csl,
             license_status, license_name, license_url, rights_basis, attribution_text,
             exclude_from_ai, acquired_at, format, status)
          values (${work.rows[0]?.id}, ${userId}, true, ${title},
                  ${q.language === 'en' ? 'en' : 'und'},
                  ${q.language === 'en' ? 'english' : 'simple'}::regconfig, ${JSON.stringify(csl)}::jsonb,
                  ${q.rights}, ${rights.name}, ${rights.url}, ${rights.basis}, ${rights.attribution},
                  ${q.exclude_ai === 'true'}, current_date, ${format}, 'ingesting')
          returning id`.execute(tx);
        const id = edition.rows[0]?.id as string;
        await sql`
          insert into library.source_file
            (edition_id, role, sha256, storage_key, media_type, byte_size, original_filename)
          values (${id}, 'original', ${stored.sha256}, ${stored.storageKey}, ${FORMAT_MEDIA[format]},
                  ${stored.byteSize}, ${q.filename})`.execute(tx);
        await sql`insert into library.ingestion_run (edition_id, pipeline_version)
                  values (${id}, ${UPLOAD_PIPELINE})`.execute(tx);
        return { id };
      });

      if ('duplicate' in result)
        return reply.code(409).send({ error: 'already_uploaded', id: result.duplicate });
      if ('overQuota' in result)
        return reply.code(413).send({ error: 'quota_exceeded', ...result.overQuota });
      void ingest(userId, result.id, bytes, format, !q.title);
      return reply.code(202).send({ id: result.id, status: 'ingesting' });
    },
  );

  app.get('/api/uploads', { preHandler: requireUser }, async (req) => {
    const userId = uid(req);
    const { uploads, usage, stalled } = await withUser(db, userId, async (tx) => {
      const { rows } = await sql<{
        id: string;
        title: string;
        author: string | null;
        kind: string;
        format: UploadFormat | 'pdf_scanned';
        status: string;
        license_status: string;
        exclude_from_ai: boolean;
        bytes: number;
        filename: string | null;
        storage_key: string;
        created_at: string;
        passages: number;
        error: string | null;
        /** For a scan: waiting for, or partway through, text recognition (3.2). */
        ocr: {
          status: string;
          done: number | null;
          pages: number | null;
          confidence: number | null;
        } | null;
        /** How well it was read (3.4). */
        quality: Quality | null;
        /** Being read again: the run's status ('running' or 'queued'). */
        rereading: string | null;
      }>`
        select e.id, e.title, e.csl->'author'->0->>'literal' as author, w.kind, e.format, e.status,
               e.license_status, e.exclude_from_ai, f.byte_size::int as bytes,
               f.original_filename as filename, f.storage_key, e.created_at,
               (select count(*)::int from library.passage p where p.edition_id = e.id) as passages,
               (select r.log from library.ingestion_run r where r.edition_id = e.id
                 and r.status = 'failed' order by r.started_at desc limit 1) as error,
               case when e.format = 'pdf_scanned' then
                 (select jsonb_build_object('status', r.status,
                                            'done', r.metrics->'ocr_pages_done',
                                            'pages', r.metrics->'pages',
                                            'confidence', r.metrics->'ocr_mean_confidence')
                    from library.ingestion_run r where r.edition_id = e.id
                   order by r.started_at desc limit 1)
               end as ocr,
               case when e.status = 'ready' then (
                 select jsonb_build_object(
                   'pages', (select count(*) from library.page g where g.edition_id = e.id),
                   'pages_without_text', (
                     select count(*) from library.page g where g.edition_id = e.id
                        and not exists (select 1 from library.passage p where p.edition_id = e.id
                                          and g.page_index between p.page_start and p.page_end)),
                   'unchecked', count(*) filter (where p.text_status = 'ocr_unreviewed'),
                   'low_confidence', count(*) filter (where p.text_status = 'ocr_unreviewed'
                                                        and p.ocr_confidence < ${LOW_CONFIDENCE}),
                   'corrected', count(*) filter (where p.text_status = 'user_corrected'),
                   'checked', count(*) filter (where p.text_status = 'verified'),
                   'with_positions', count(*) filter (where p.geometry is not null),
                   'confidence', (select avg(g.ocr_mean_confidence) from library.page g
                                   where g.edition_id = e.id),
                   'marks_need_review', (select count(*) from study.anchor a
                                          where a.edition_id = e.id and a.status = 'needs_review'),
                   'last_read', (select jsonb_build_object('at', r.finished_at, 'metrics', r.metrics,
                                                          'warnings', r.log)
                                   from library.ingestion_run r
                                  where r.edition_id = e.id and r.status = 'succeeded'
                                  order by r.finished_at desc nulls last limit 1),
                   'last_failure', (select r.log from library.ingestion_run r
                                     where r.edition_id = e.id and r.status = 'failed'
                                       and r.started_at > coalesce((select max(s.started_at)
                                             from library.ingestion_run s where s.edition_id = e.id
                                              and s.status = 'succeeded'), '-infinity')
                                     order by r.started_at desc limit 1))
                   from library.passage p where p.edition_id = e.id)
               end as quality,
               (select r.status from library.ingestion_run r
                 where r.edition_id = e.id and e.status = 'ready'
                   and r.status in ('running', 'queued', 'ocr_done')
                 order by r.started_at desc limit 1) as rereading
          from library.edition e
          join library.work w on w.id = e.work_id
          join library.source_file f on f.edition_id = e.id and f.role = 'original'
         where e.owner_user_id = ${userId} and e.uploaded_by_user
         order by e.created_at desc`.execute(tx);
      return {
        uploads: rows,
        usage: await quota(tx, userId),
        // Reads cut short by a restart: this process is not reading them.
        // (A scan waiting for text recognition is the worker's, not stalled.)
        stalled: rows.filter(
          (r) =>
            (r.status === 'ingesting' || r.rereading === 'running') &&
            r.format !== 'pdf_scanned' &&
            !ingesting.has(r.id),
        ),
      };
    });
    if (storageDir)
      for (const s of stalled) {
        const bytes = await readFile(join(storageDir, s.storage_key)).catch(() => null);
        if (bytes)
          void ingest(
            userId,
            s.id,
            new Uint8Array(bytes),
            s.format as UploadFormat,
            false,
            s.status === 'ready',
          );
      }
    return {
      uploads: uploads.map(({ storage_key: _k, ...u }) => u),
      ...usage,
    };
  });

  app.patch('/api/uploads/:id', { preHandler: requireUser }, async (req, reply) => {
    const id = editionId(req);
    const p = UploadPatch.parse(req.body);
    return withUser(db, uid(req), async (tx) => {
      const found = await sql<{ work_id: string }>`
        select work_id from library.edition where id = ${id} and uploaded_by_user
          and owner_user_id = ${uid(req)}`.execute(tx);
      const workId = found.rows[0]?.work_id;
      if (!workId) return reply.code(404).send({ error: 'not_found' });
      if (p.title !== undefined) await setTitle(tx, id, p.title);
      if (p.author !== undefined) await setAuthor(tx, id, p.author);
      if (p.kind !== undefined)
        await sql`update library.work set kind = ${p.kind} where id = ${workId}`.execute(tx);
      if (p.exclude_from_ai !== undefined)
        await sql`update library.edition set exclude_from_ai = ${p.exclude_from_ai}
                   where id = ${id}`.execute(tx);
      return { ok: true };
    });
  });

  /**
   * Read a book again (3.4): its stored file, or a better copy sent as the
   * body (?filename=…). The text it has stays readable until the new reading
   * is in; then passages are matched so your marks and corrections stay.
   */
  app.post(
    '/api/uploads/:id/reread',
    { preHandler: requireUser, bodyLimit: MAX_UPLOAD_BYTES },
    async (req, reply) => {
      if (!storageDir) return reply.code(503).send({ error: 'uploads_not_configured' });
      const id = editionId(req);
      const userId = uid(req);
      const body = req.body instanceof Buffer && req.body.byteLength > 0 ? req.body : null;
      const filename = z
        .object({ filename: z.string().trim().min(1).max(300).optional() })
        .parse(req.query).filename;
      const fresh = body ? new Uint8Array(body) : null;
      const freshFormat = fresh ? sniffFormat(fresh, filename ?? 'upload') : null;
      if (fresh && !freshFormat)
        return reply.code(415).send({
          error: 'unsupported_format',
          message: 'Upload a PDF (scanned or not), EPUB, HTML or plain text file.',
        });

      const result = await withUser(db, userId, async (tx) => {
        const e = (
          await sql<{
            status: string;
            format: UploadFormat | 'pdf_scanned';
            storage_key: string;
            byte_size: number;
          }>`
            select e.status, e.format, f.storage_key, f.byte_size::int as byte_size
              from library.edition e
              join library.source_file f on f.edition_id = e.id and f.role = 'original'
             where e.id = ${id} and e.owner_user_id = ${userId} and e.uploaded_by_user
             for update of e`.execute(tx)
        ).rows[0];
        if (!e) return { error: 404 as const };
        const busy = await sql`select 1 from library.ingestion_run where edition_id = ${id}
                                and status in ('running', 'queued')`.execute(tx);
        if (busy.rows.length > 0 || e.status === 'ingesting') return { error: 409 as const };
        let format = e.format;
        let storageKey = e.storage_key;
        if (fresh && freshFormat) {
          const usage = await quota(tx, userId);
          if (usage.used - e.byte_size + fresh.byteLength > usage.quota)
            return { error: 413 as const, usage };
          const stored = await store(storageDir, fresh);
          await sql`
            update library.source_file
               set sha256 = ${stored.sha256}, storage_key = ${stored.storageKey},
                   media_type = ${FORMAT_MEDIA[freshFormat]}, byte_size = ${stored.byteSize},
                   original_filename = coalesce(${filename ?? null}, original_filename)
             where edition_id = ${id} and role = 'original'`.execute(tx);
          format = freshFormat;
          storageKey = stored.storageKey;
        }
        // A book whose first reading failed is simply read again from the start.
        const again = e.status === 'ready';
        await sql`update library.edition
                     set format = ${format}, updated_at = now(),
                         status = ${again ? 'ready' : 'ingesting'}
                   where id = ${id}`.execute(tx);
        // A scan goes back to the ingestion worker; anything else is read here.
        const scan = format === 'pdf_scanned';
        await sql`insert into library.ingestion_run (edition_id, pipeline_version, status)
                  values (${id}, ${UPLOAD_PIPELINE}, ${scan ? 'queued' : 'running'})`.execute(tx);
        return { format, storageKey, again, scan };
      });
      if ('error' in result) {
        if (result.error === 404) return reply.code(404).send({ error: 'not_found' });
        if (result.error === 413)
          return reply.code(413).send({ error: 'quota_exceeded', ...result.usage });
        return reply.code(409).send({
          error: 'busy',
          message: 'This book is being read already.',
        });
      }
      if (!result.scan) {
        const bytes = fresh ?? new Uint8Array(await readFile(join(storageDir, result.storageKey)));
        void ingest(userId, id, bytes, result.format as UploadFormat, false, result.again);
      }
      return reply.code(202).send({ id, status: result.scan ? 'queued' : 'reading' });
    },
  );

  app.delete('/api/uploads/:id', { preHandler: requireUser }, async (req, reply) => {
    const id = editionId(req);
    return withUser(db, uid(req), async (tx) => {
      const found = await sql<{ work_id: string }>`
        select work_id from library.edition where id = ${id} and uploaded_by_user
          and owner_user_id = ${uid(req)}`.execute(tx);
      const workId = found.rows[0]?.work_id;
      if (!workId) return reply.code(404).send({ error: 'not_found' });
      if (ingesting.has(id)) return reply.code(409).send({ error: 'still_reading' });
      const cited = await sql`
        select 1 from writing.citation c join study.anchor a on a.id = c.anchor_id
         where a.edition_id = ${id} limit 1`.execute(tx);
      if (cited.rows.length > 0) return reply.code(409).send({ error: 'cited_in_writing' });

      // Your highlights, bookmarks and place in it go with it (and leave your other devices).
      await sql`delete from study.tagging t using study.highlight h, study.anchor a
                 where t.highlight_id = h.id and h.anchor_id = a.id and a.edition_id = ${id}`.execute(
        tx,
      );
      await sql`delete from study.tagging t using study.bookmark b, study.anchor a
                 where t.bookmark_id = b.id and b.anchor_id = a.id and a.edition_id = ${id}`.execute(
        tx,
      );
      await sql`delete from study.highlight h using study.anchor a
                 where h.anchor_id = a.id and a.edition_id = ${id}`.execute(tx);
      await sql`delete from study.bookmark b using study.anchor a
                 where b.anchor_id = a.id and a.edition_id = ${id}`.execute(tx);
      await sql`delete from study.reading_position where edition_id = ${id}`.execute(tx);
      await sql`delete from study.anchor where edition_id = ${id}`.execute(tx);
      await sql`delete from writing.project_item where edition_id = ${id}`.execute(tx);
      await sql`delete from study.tagging where edition_id = ${id}`.execute(tx);
      await sql`update library.edition set terms_file_id = null where id = ${id}`.execute(tx);
      await sql`delete from library.passage where edition_id = ${id}`.execute(tx);
      await sql`delete from library.section where edition_id = ${id}`.execute(tx);
      await sql`delete from library.page where edition_id = ${id}`.execute(tx);
      await sql`delete from library.ingestion_run where edition_id = ${id}`.execute(tx);
      await sql`delete from library.source_file where edition_id = ${id}`.execute(tx);
      await sql`delete from library.edition where id = ${id}`.execute(tx);
      await sql`delete from library.work w where w.id = ${workId}
                   and not exists (select 1 from library.edition e where e.work_id = w.id)`.execute(
        tx,
      );
      // The stored file stays: files are content-addressed and may be shared by
      // another upload; an unreferenced file is removed by storage clean-up.
      return { ok: true };
    });
  });

  app.get('/api/uploads/:id/original', { preHandler: requireUser }, async (req, reply) => {
    if (!storageDir) return reply.code(503).send({ error: 'uploads_not_configured' });
    const id = editionId(req);
    const file = await withUser(db, uid(req), async (tx) => {
      const { rows } = await sql<{ storage_key: string; media_type: string; name: string | null }>`
        select f.storage_key, f.media_type, f.original_filename as name
          from library.source_file f join library.edition e on e.id = f.edition_id
         where f.edition_id = ${id} and f.role = 'original' and e.uploaded_by_user
           and e.owner_user_id = ${uid(req)}`.execute(tx);
      return rows[0];
    });
    if (!file) return reply.code(404).send({ error: 'not_found' });
    const bytes = await readFile(join(storageDir, file.storage_key));
    const name = (file.name ?? 'upload').replace(/[^\w.\- ]+/g, '_');
    return reply
      .header('content-type', file.media_type)
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('cache-control', 'private, no-store')
      .send(bytes);
  });
}

async function isReady(db: Db, userId: string, id: string): Promise<boolean> {
  const r = await withUser(db, userId, (tx) =>
    sql<{ status: string }>`select status from library.edition where id = ${id}`.execute(tx),
  ).catch(() => null);
  return r?.rows[0]?.status === 'ready';
}

async function setTitle(tx: Tx, id: string, title: string) {
  await sql`update library.edition set title = ${title},
                   csl = jsonb_set(csl, '{title}', to_jsonb(${title}::text)), updated_at = now()
             where id = ${id}`.execute(tx);
  await sql`update library.work w set title = ${title}
              from library.edition e where e.id = ${id} and w.id = e.work_id`.execute(tx);
}

async function setAuthor(tx: Tx, id: string, author: string | null) {
  await sql`update library.edition set updated_at = now(),
                   csl = case when ${author}::text is null or ${author}::text = '' then csl - 'author'
                              else jsonb_set(csl, '{author}',
                                     jsonb_build_array(jsonb_build_object('literal', ${author}::text)))
                         end
             where id = ${id}`.execute(tx);
}

async function quota(tx: Tx, userId: string): Promise<{ used: number; quota: number }> {
  const { rows } = await sql<{ used: string; quota: string }>`
    select coalesce((select sum(f.byte_size) from library.source_file f
                       join library.edition e on e.id = f.edition_id
                      where e.owner_user_id = ${userId} and e.uploaded_by_user
                        and f.role = 'original'), 0)::text as used,
           (select storage_quota_bytes from core.app_user where id = ${userId})::text as quota`.execute(
    tx,
  );
  return { used: Number(rows[0]?.used ?? 0), quota: Number(rows[0]?.quota ?? 0) };
}

/**
 * Build the passages of scans the ingestion worker has read (3.2): claim each
 * finished run, read the worker's output from the store, and write it like any
 * other upload, as text recognition's unreviewed text. Called on a timer; safe
 * to call from several processes (a run is claimed by one).
 */
export async function finishOcr(
  db: Db,
  storageDir: string,
  log: { error: (o: object, m: string) => void },
): Promise<number> {
  let done = 0;
  for (;;) {
    const job = (
      await sql<{ run_id: string; edition_id: string; owner_user_id: string }>`
        select * from library.claim_ocr_result()`.execute(db)
    ).rows[0];
    if (!job) return done;
    const { run_id: runId, edition_id: id, owner_user_id: owner } = job;
    try {
      await withUser(db, owner, async (tx) => {
        const file = (
          await sql<{ storage_key: string }>`
            select storage_key from library.source_file
             where edition_id = ${id} and role = 'ocr_output'
             order by created_at desc limit 1`.execute(tx)
        ).rows[0];
        if (!file) throw new UploadError('Text recognition left no result for this file.');
        const result = JSON.parse(
          await readFile(join(storageDir, file.storage_key), 'utf8'),
        ) as OcrResult;
        const parsed = buildOcrEdition(result);
        await writeText(tx, id, parsed, { engine: result.engine });
      });
      done++;
    } catch (err) {
      const message =
        err instanceof UploadError ? err.message : 'The recognised text could not be read.';
      if (!(err instanceof UploadError)) log.error({ err, edition: id }, 'finishing a scan failed');
      await withUser(db, owner, async (tx) => {
        await sql`update library.ingestion_run set status = 'failed', finished_at = now(),
                         log = ${message} where id = ${runId}`.execute(tx);
        // A book read again keeps the text it had.
        await sql`update library.edition set status = 'failed', updated_at = now()
                   where id = ${id}
                     and not exists (select 1 from library.passage where edition_id = ${id})`.execute(
          tx,
        );
      }).catch((e) => log.error({ err: e }, 'could not record a failed scan'));
    }
  }
}

/** Write a read file's sections, passages and pages, and mark the edition ready. */
async function writeText(
  tx: Tx,
  editionId: string,
  ed: ImportedEdition,
  /** Text recognition read it: its text is unreviewed, with confidences (3.2). */
  ocr?: { engine: string },
) {
  const original = await sql<{ id: string; fts: string }>`
    select f.id, e.fts_config::text as fts from library.source_file f
      join library.edition e on e.id = f.edition_id
     where f.edition_id = ${editionId} and f.role = 'original'`.execute(tx);
  const fileId = original.rows[0]?.id as string;
  const fts = original.rows[0]?.fts ?? 'english';

  const writePages = async (t: Tx) => {
    if (ed.pages.length === 0) return;
    await sql`
      insert into library.page (edition_id, page_index, page_label, source_file_id, text_origin,
                                width, height, ocr_engine, ocr_mean_confidence)
      select ${editionId}, i - 1, label, ${fileId}, ${ocr ? 'ocr' : 'born_digital'}, w, h,
             ${ocr?.engine ?? null}, c
        from unnest(${ed.pages}::text[],
                    ${ed.pages.map((_, i) => ed.pageSizes?.[i]?.[0] ?? null)}::real[],
                    ${ed.pages.map((_, i) => ed.pageSizes?.[i]?.[1] ?? null)}::real[],
                    ${ed.pages.map((_, i) => ed.pageConfidence?.[i] ?? null)}::real[])
          with ordinality as t(label, w, h, c, i)
      on conflict (edition_id, page_index) do update
         set page_label = excluded.page_label, source_file_id = excluded.source_file_id,
             text_origin = excluded.text_origin, width = excluded.width, height = excluded.height,
             ocr_engine = excluded.ocr_engine, ocr_mean_confidence = excluded.ocr_mean_confidence`.execute(
      t,
    );
  };
  const lowConfidence = ocr
    ? {
        low_confidence_passages: ed.passages.filter((p) => (p.ocrConfidence ?? 1) < LOW_CONFIDENCE)
          .length,
      }
    : {};

  // Read again (3.4): matched into the text it had, keeping passage ids.
  const had =
    await sql`select 1 from library.passage where edition_id = ${editionId} limit 1`.execute(tx);
  if (had.rows.length > 0) {
    const merged = await mergeText(tx, editionId, ed, ocr, writePages);
    await sql`
      update library.ingestion_run set status = 'succeeded', finished_at = now(),
             resulting_text_version = (select text_version from library.edition where id = ${editionId}),
             log = ${ed.warnings.join('\n') || null},
             metrics = metrics || ${JSON.stringify({
               pages: ed.pages.length,
               sections: ed.sections.length,
               ...merged,
               ...lowConfidence,
               reread: true,
             })}::jsonb
       where edition_id = ${editionId} and status = 'running'`.execute(tx);
    await sql`update library.edition set status = 'ready', updated_at = now()
               where id = ${editionId}`.execute(tx);
    return;
  }
  await writePages(tx);

  const sectionIds = new Map<string, string>();
  for (const s of ed.sections) sectionIds.set(s.key, crypto.randomUUID());
  for (let i = 0; i < ed.sections.length; i += BATCH) {
    const chunk = ed.sections.slice(i, i + BATCH);
    await sql`
      insert into library.section (id, edition_id, parent_id, seq, kind, label, title, canon_ref)
      select id, ${editionId}, parent, seq, kind, label, title, canon
        from unnest(${chunk.map((s) => sectionIds.get(s.key))}::uuid[],
                    ${chunk.map((s) => (s.parentKey ? (sectionIds.get(s.parentKey) ?? null) : null))}::uuid[],
                    ${chunk.map((_, j) => i + j + 1)}::int[],
                    ${chunk.map((s) => s.kind)}::text[],
                    ${chunk.map((s) => s.label)}::text[],
                    ${chunk.map((s) => s.title)}::text[],
                    ${chunk.map((s) => s.canonRef)}::text[])
          as t(id, parent, seq, kind, label, title, canon)`.execute(tx);
  }
  for (let i = 0; i < ed.passages.length; i += BATCH) {
    const chunk = ed.passages.slice(i, i + BATCH);
    await sql`
      insert into library.passage (edition_id, section_id, seq, passage_key, kind, text, markup,
                                   page_start, page_end, page_breaks, geometry, fts_config,
                                   text_status, ocr_confidence)
      select ${editionId}, section, seq, key, kind, text, markup, ps, pe, pb, geo, ${fts}::regconfig,
             ${ocr ? 'ocr_unreviewed' : 'as_ingested'}, conf
        from unnest(${chunk.map((p) => sectionIds.get(p.sectionKey) ?? null)}::uuid[],
                    ${chunk.map((_, j) => i + j + 1)}::int[],
                    ${chunk.map((p) => p.key)}::text[],
                    ${chunk.map((p) => p.kind)}::text[],
                    ${chunk.map((p) => p.text)}::text[],
                    ${chunk.map((p) => JSON.stringify(p.markup))}::jsonb[],
                    ${chunk.map((p) => p.pageStart)}::int[],
                    ${chunk.map((p) => p.pageEnd)}::int[],
                    ${chunk.map((p) => JSON.stringify(p.pageBreaks))}::jsonb[],
                    ${chunk.map((p) => (p.geometry ? JSON.stringify(p.geometry) : null))}::jsonb[],
                    ${chunk.map((p) => p.ocrConfidence ?? null)}::real[])
          as t(section, seq, key, kind, text, markup, ps, pe, pb, geo, conf)`.execute(tx);
  }
  await sql`
    update library.ingestion_run set status = 'succeeded', finished_at = now(),
           resulting_text_version = 1, log = ${ed.warnings.join('\n') || null},
           metrics = metrics || ${JSON.stringify({
             pages: ed.pages.length,
             sections: ed.sections.length,
             passages: ed.passages.length,
             ...lowConfidence,
           })}::jsonb
     where edition_id = ${editionId} and status = 'running'`.execute(tx);
  await sql`update library.edition set status = 'ready', updated_at = now()
             where id = ${editionId}`.execute(tx);
}
