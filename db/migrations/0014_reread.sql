-- =============================================================================
-- Migration 0014: reading a book again (milestone 3.4).
--
-- A book that already has text can be read again (apps/api/src/reread.ts):
-- it stays readable meanwhile, so a scan read again is queued for the
-- ingestion worker while its edition is still 'ready'. The worker's claim
-- takes those too.
-- =============================================================================

create or replace function library.claim_ocr_job(worker text)
returns table (run_id uuid, edition_id uuid, owner_user_id uuid, storage_key text, language text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  with next as (
    select r.id from library.ingestion_run r
      join library.edition e on e.id = r.edition_id
     where e.format = 'pdf_scanned' and e.status in ('ingesting', 'ready')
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
revoke all on function library.claim_ocr_job(text) from public;
grant execute on function library.claim_ocr_job(text) to rlw_app;
