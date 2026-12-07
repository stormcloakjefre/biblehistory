-- =============================================================================
-- Migration 0015: semantic search (milestone 4.1, architecture §5.2).
--
-- One embedding model to start: multilingual-e5-small (384 dimensions), run
-- locally by the API (transformers.js), so embedding costs nothing. Chunks are
-- runs of passages (@rlw/core chunkPassages). Each edition records which text
-- version, chunker and model its chunks were made from, so only editions that
-- changed are chunked again.
--
-- The shared library is embedded by the operator's command-line job (as the
-- admin role). A user's own uploads are embedded by the API as that user:
-- the policies below allow writing chunks only for one's own uploads.
-- =============================================================================

insert into ai.embedding_model (id, provider, model, dimensions)
  overriding system value
  values (1, 'local-transformers', 'Xenova/multilingual-e5-small', 384)
  on conflict do nothing;
select setval(pg_get_serial_sequence('ai.embedding_model', 'id'),
              greatest(1, (select max(id) from ai.embedding_model)));

create index library_chunk_embedding_m1_idx on ai.library_chunk_embedding
  using hnsw ((embedding::vector(384)) vector_cosine_ops) where model_id = 1;
create index library_chunk_edition_idx on ai.library_chunk (edition_id);
create index library_chunk_start_idx on ai.library_chunk (start_passage_id);

-- Where each edition's chunks came from.
create table ai.chunk_state (
  edition_id       uuid not null references library.edition on delete cascade,
  model_id         smallint not null references ai.embedding_model,
  text_version     integer not null,
  chunker_version  text not null,
  chunks           integer not null,
  updated_at       timestamptz not null default now(),
  primary key (edition_id, model_id)
);
alter table ai.chunk_state enable row level security;
create policy via_edition on ai.chunk_state for select
  using (exists (select 1 from library.edition e where e.id = edition_id));

-- Writing chunks for your own uploads.
do $$
declare t text;
begin
  foreach t in array array['ai.library_chunk', 'ai.chunk_state'] loop
    execute format('create policy own_upload on %s for all
      using (exists (select 1 from library.edition e where e.id = edition_id
                      and e.owner_user_id = core.current_user_id() and e.uploaded_by_user))
      with check (exists (select 1 from library.edition e where e.id = edition_id
                           and e.owner_user_id = core.current_user_id() and e.uploaded_by_user))', t);
  end loop;
end $$;
create policy own_upload on ai.library_chunk_embedding for all
  using (exists (select 1 from ai.library_chunk c join library.edition e on e.id = c.edition_id
                  where c.id = chunk_id and e.owner_user_id = core.current_user_id()
                    and e.uploaded_by_user))
  with check (exists (select 1 from ai.library_chunk c join library.edition e on e.id = c.edition_id
                       where c.id = chunk_id and e.owner_user_id = core.current_user_id()
                         and e.uploaded_by_user));
grant select, insert, update, delete on ai.library_chunk, ai.library_chunk_embedding, ai.chunk_state
  to rlw_app;

-- Uploads whose chunks are missing or out of date, across users, for the
-- API's background indexer: only what it needs to act as each owner.
create function ai.uploads_to_index(p_model smallint, p_chunker text)
returns table (edition_id uuid, owner_user_id uuid)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select e.id, e.owner_user_id from library.edition e
    left join ai.chunk_state s on s.edition_id = e.id and s.model_id = p_model
   where e.uploaded_by_user and e.status = 'ready'
     and (s.edition_id is null or s.text_version <> e.text_version
          or s.chunker_version <> p_chunker)
   order by e.updated_at
   limit 20
$$;
revoke all on function ai.uploads_to_index(smallint, text) from public;
grant execute on function ai.uploads_to_index(smallint, text) to rlw_app;
