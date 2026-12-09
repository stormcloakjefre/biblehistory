-- =============================================================================
-- Migration 0019: scripture mentions, for the Passage Guide.
--
-- Commentaries, homilies and treatises mark the Bible passages they cite
-- (a 'scripture' span with an OSIS reference, e.g. from ThML's scripRef).
-- This table lists each one as a canonical verse range, so "what in the
-- library discusses John 3:16?" is one indexed overlap query. It is kept in
-- step with passage markup by a trigger, so imports, re-imports and uploads
-- need no extra step.
-- =============================================================================

-- An OSIS reference as a range of canonical ordinals (library.bible_ord):
-- 'John.3.16', 'John.3' (the whole chapter), 'John.3.16-John.3.18',
-- 'Ps.23-Ps.24'. Null for anything else (another work's reference, a typo).
create function library.osis_range(ref text) returns int4range
language plpgsql stable set search_path = library, pg_temp as $$
declare
  a text[] := string_to_array(split_part(ref, '-', 1), '.');
  b text[] := string_to_array(coalesce(nullif(split_part(ref, '-', 2), ''), split_part(ref, '-', 1)), '.');
  ba smallint;
  bb smallint;
  s integer;
  e integer;
begin
  if array_length(a, 1) not between 2 and 3 or array_length(b, 1) not between 2 and 3
     or a[2] !~ '^\d{1,3}$' or b[2] !~ '^\d{1,3}$'
     or coalesce(a[3], '0') !~ '^\d{1,3}$' or coalesce(b[3], '0') !~ '^\d{1,3}$' then
    return null;
  end if;
  select num into ba from bible_book where osis = a[1];
  select num into bb from bible_book where osis = b[1];
  if ba is null or bb is null then return null; end if;
  s := bible_ord(ba, a[2]::integer, coalesce(a[3], '0')::integer);
  e := bible_ord(bb, b[2]::integer, coalesce(b[3], '999')::integer);
  if e < s then return null; end if;
  return int4range(s, e, '[]');
end $$;

create table library.scripture_mention (
  passage_id   uuid not null references library.passage on delete cascade,
  edition_id   uuid not null references library.edition on delete cascade,
  span_start   integer not null,          -- where the reference is in the passage's text
  canon_range  int4range not null,
  primary key (passage_id, span_start, canon_range)
);
create index scripture_mention_range_idx on library.scripture_mention using gist (canon_range);
create index scripture_mention_edition_idx on library.scripture_mention (edition_id);

alter table library.scripture_mention enable row level security;
create policy via_passage on library.scripture_mention for select
  using (exists (select 1 from library.passage p where p.id = passage_id));
grant select on library.scripture_mention to rlw_app;

-- The mentions in one passage's markup.
create function library.passage_mentions(p library.passage)
returns table (span_start integer, canon_range int4range)
language sql stable set search_path = library, pg_temp as $$
  select distinct (m->>'start')::integer, osis_range(r)
    from jsonb_array_elements(p.markup) m,
         regexp_split_to_table(trim(m->'attrs'->>'osis'), '\s+') r
   where m->>'type' = 'scripture' and m->'attrs'->>'osis' is not null
     and osis_range(r) is not null
$$;

-- Kept in step with the passage. Security definer: a user's own upload is
-- imported as that user, who cannot write this table directly.
create function library.sync_scripture_mentions() returns trigger
language plpgsql security definer set search_path = library, pg_temp as $$
begin
  delete from scripture_mention where passage_id = new.id;
  insert into scripture_mention (passage_id, edition_id, span_start, canon_range)
  select new.id, new.edition_id, m.span_start, m.canon_range
    from passage_mentions(new) m
  on conflict do nothing;
  return null;
end $$;
create trigger sync_scripture_mentions after insert or update of markup on library.passage
  for each row execute function library.sync_scripture_mentions();

-- What the library holds already.
insert into library.scripture_mention (passage_id, edition_id, span_start, canon_range)
select p.id, p.edition_id, m.span_start, m.canon_range
  from library.passage p, library.passage_mentions(p) m
 where p.markup @> '[{"type": "scripture"}]'
on conflict do nothing;
