-- =============================================================================
-- Migration 0013: reading scanned books (milestone 3.2, architecture §4.2–4.3).
--
-- An uploaded PDF with no text layer is no longer refused: its ingestion run
-- waits as 'queued' for text recognition. The Python worker (workers/ingest)
-- claims it, recognises each page (Tesseract), stores what it read, with
-- every word's box and confidence, as a source_file with role 'ocr_output',
-- and marks the run 'ocr_done'. The API then builds the passages from that,
-- with the same code that reads born-digital PDFs, and the edition is ready.
--
-- Jobs belong to many users, and row-level security hides each user's
-- uploads from the others. The worker and the API's finishing step find
-- their next job through the two functions below (security definer), which
-- return only what is needed to act as that job's owner; everything after
-- that runs as the owner, under the usual policies.
-- =============================================================================

alter table library.ingestion_run drop constraint ingestion_run_status_check;
alter table library.ingestion_run add constraint ingestion_run_status_check
  check (status in ('queued','running','ocr_done','succeeded','failed','superseded'));
alter table library.ingestion_run add column claimed_by text;
create index ingestion_run_waiting_idx on library.ingestion_run (status, started_at)
  where status in ('queued','ocr_done');

-- The worker: take the oldest queued scan, or one whose worker vanished
-- (claimed over an hour ago and still running), and mark it running.
create function library.claim_ocr_job(worker text)
returns table (run_id uuid, edition_id uuid, owner_user_id uuid, storage_key text, language text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  with next as (
    select r.id from library.ingestion_run r
      join library.edition e on e.id = r.edition_id
     where e.format = 'pdf_scanned' and e.status = 'ingesting'
       and (r.status = 'queued'
            or (r.status = 'running' and r.claimed_by is not null
                and r.started_at < now() - interval '1 hour'))
     order by r.started_at
     limit 1
     for update of r skip locked
  )
  update library.ingestion_run r
     set status = 'running', claimed_by = worker, started_at = now()
    from next, library.edition e, library.source_file f
   where r.id = next.id and e.id = r.edition_id
     and f.edition_id = e.id and f.role = 'original'
  returning r.id, e.id, e.owner_user_id, f.storage_key, e.language;
$$;

-- The API: take a run the worker has finished reading, to build its passages
-- (or one an API process took and did not finish within ten minutes).
create function library.claim_ocr_result()
returns table (run_id uuid, edition_id uuid, owner_user_id uuid)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  with next as (
    select r.id from library.ingestion_run r
     where r.status = 'ocr_done'
        or (r.status = 'running' and r.claimed_by = 'api'
            and r.started_at < now() - interval '10 minutes')
     order by r.started_at
     limit 1
     for update skip locked
  )
  update library.ingestion_run r set status = 'running', claimed_by = 'api', started_at = now()
    from next, library.edition e
   where r.id = next.id and e.id = r.edition_id
  returning r.id, e.id, e.owner_user_id;
$$;

revoke all on function library.claim_ocr_job(text) from public;
revoke all on function library.claim_ocr_result() from public;
grant execute on function library.claim_ocr_job(text) to rlw_app;
grant execute on function library.claim_ocr_result() to rlw_app;
