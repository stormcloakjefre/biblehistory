-- =============================================================================
-- Migration 0021: word study.
--
-- Bibles imported with Strong's numbers (eBible's KJV and others) mark each
-- word with the number of the Hebrew or Greek word behind it: a 'word' span
-- with attrs.strong ('H430', or several: 'H430 H853'). A lexicon dataset
-- gives each number its original word, transliteration and meaning, and
-- word_occurrence lists where every number is used, kept in step with
-- passage markup by a trigger (as scripture_mention is).
-- =============================================================================

create table library.lexicon_entry (
  strong           text primary key,           -- 'H430', 'G3056'
  dataset          text not null references library.dataset on delete cascade,
  lemma            text not null,              -- the word in Hebrew or Greek
  transliteration  text,
  pronunciation    text,
  definition       text,
  kjv_usage        text,                       -- how the KJV renders it
  derivation       text,
  check (strong ~ '^[HG][1-9][0-9]{0,4}$')
);
grant select on library.lexicon_entry to rlw_app;

create table library.word_occurrence (
  passage_id  uuid not null references library.passage on delete cascade,
  edition_id  uuid not null references library.edition on delete cascade,
  strong      text not null,
  span_start  integer not null,               -- the word's place in the passage text
  span_end    integer not null,
  primary key (passage_id, span_start, strong)
);
create index word_occurrence_strong_idx on library.word_occurrence (strong, edition_id);

alter table library.word_occurrence enable row level security;
create policy via_passage on library.word_occurrence for select
  using (exists (select 1 from library.passage p where p.id = passage_id));
grant select on library.word_occurrence to rlw_app;

-- The Strong's-numbered words in one passage's markup.
create function library.passage_words(p library.passage)
returns table (span_start integer, span_end integer, strong text)
language sql stable set search_path = library, pg_temp as $$
  select distinct (m->>'start')::integer, (m->>'end')::integer, s
    from jsonb_array_elements(p.markup) m,
         regexp_split_to_table(trim(m->'attrs'->>'strong'), '\s+') s
   where m->>'type' = 'word' and s ~ '^[HG][1-9][0-9]{0,4}$'
$$;

create function library.sync_word_occurrences() returns trigger
language plpgsql security definer set search_path = library, pg_temp as $$
begin
  delete from word_occurrence where passage_id = new.id;
  insert into word_occurrence (passage_id, edition_id, strong, span_start, span_end)
  select new.id, new.edition_id, w.strong, w.span_start, w.span_end
    from passage_words(new) w
  on conflict do nothing;
  return null;
end $$;
create trigger sync_word_occurrences after insert or update of markup on library.passage
  for each row execute function library.sync_word_occurrences();

insert into library.word_occurrence (passage_id, edition_id, strong, span_start, span_end)
select p.id, p.edition_id, w.strong, w.span_start, w.span_end
  from library.passage p, library.passage_words(p) w
 where p.markup @> '[{"type": "word"}]'
on conflict do nothing;
