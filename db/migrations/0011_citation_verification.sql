-- =============================================================================
-- Migration 0011: checking citations (milestone 2.2, architecture §6.5, S7).
--
-- A writer marks a citation as checked against its source. The server, not
-- the device, records what was checked: the hash of the cited text as it is
-- at that moment (a library passage), or of the quoted words and place as
-- entered (a source outside the library, checked against the writer's own
-- copy). verified_against_hash and verified_at are only ever set here.
--
-- When a library text changes under a citation (an OCR correction, a
-- re-import), the citation goes back to needs_verification, and the change
-- reaches every device through the change log. A citation is never left
-- saying "checked" about words the source no longer has.
-- =============================================================================

create function writing.citation_text_changed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update writing.citation c
     set verification = 'needs_verification', updated_at = now()
    from study.anchor a
    join library.passage s on s.id = a.start_passage_id
    join library.passage e on e.id = a.end_passage_id
   where c.anchor_id = a.id
     and a.edition_id = new.edition_id
     and new.seq between s.seq and e.seq
     and c.verification <> 'needs_verification';
  return null;
end $$;

create trigger citation_text_changed after update of text on library.passage
  for each row when (old.text is distinct from new.text)
  execute function writing.citation_text_changed();

-- The hash a check records: of the cited text now, or of a source citation's words and place.
create function writing.citation_check_hash(c writing.citation) returns bytea
language sql stable as $$
  select case
    when c.anchor_id is not null then (
      select sha256(convert_to(study.resolve_text(a.edition_id, a.start_passage_id, a.start_offset,
                                                  a.end_passage_id, a.end_offset), 'UTF8'))
        from study.anchor a
       where a.id = c.anchor_id
         -- Only while the text is still what the anchor was made against.
         and study.resolve_text(a.edition_id, a.start_passage_id, a.start_offset,
                                a.end_passage_id, a.end_offset) = a.exact)
    else sha256(convert_to(coalesce(c.quoted_text, '') || E'\u001f' || coalesce(c.locator, ''), 'UTF8'))
  end
$$;
