-- =============================================================================
-- Migration 0012: links between documents and backlinks (milestone 2.4).
--
-- writing.document_link and writing.document_citation (migration 0001) are
-- indexes derived from a document's body (architecture §3 rule 5): what it
-- links to, and which citations it uses. They are rebuilt from
-- writing.document.content whenever a body is synced, and again when a
-- document or citation a body mentions reaches the server after the body did
-- (with offline sync either can arrive first). Nobody writes them by hand.
--
-- Links and citations that point at something the user cannot see (another
-- user's document, a citation not yet synced) are left out, never stored.
-- =============================================================================

create function writing.rebuild_document_index(doc uuid) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  body jsonb;
begin
  select content into body from writing.document where id = doc;
  delete from writing.document_link where from_document_id = doc;
  delete from writing.document_citation where document_id = doc;
  if body is null then return; end if;

  insert into writing.document_link (from_document_id, to_document_id, to_block_id)
  select distinct doc, t.id, coalesce(n->'attrs'->>'blockId', '')
    from jsonb_path_query(body, 'strict $.** ? (@.type == "docLink")') n
    join writing.document t
      on t.id::text = n->'attrs'->>'documentId'
   where t.id <> doc;

  insert into writing.document_citation (document_id, citation_id, occurrences)
  select doc, c.id, least(count(*), 32767)::smallint
    from jsonb_path_query(body, 'strict $.** ? (@.type == "citation")') n
    join writing.citation c on c.id::text = n->'attrs'->>'citationId'
   group by c.id;
end $$;

-- Rebuild the bodies that mention an id (a document or citation that just arrived).
create function writing.reindex_mentions(target uuid) returns void
language sql set search_path = pg_catalog, pg_temp as $$
  select writing.rebuild_document_index(d.id)
    from writing.document d
   where d.content::text like '%' || target::text || '%';
$$;

-- Fill the indexes for what is already there. (Run as the owner: every user.)
select writing.rebuild_document_index(id) from writing.document;

create index document_link_to_idx on writing.document_link (to_document_id);
create index document_citation_citation_idx on writing.document_citation (citation_id);

grant execute on function writing.rebuild_document_index(uuid) to rlw_app;
grant execute on function writing.reindex_mentions(uuid) to rlw_app;
