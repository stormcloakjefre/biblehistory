-- =============================================================================
-- Migration 0005: accent-insensitive search for Greek and Hebrew (milestone 1.2).
--
-- Editions searched with the 'simple' configuration (Greek, Hebrew) are
-- indexed with their marks folded away, so "λογος" finds "λόγος" and a
-- Hebrew word typed without vowel points finds the pointed text:
--   * Greek accents and breathings (combining marks after NFD),
--   * Hebrew cantillation and vowel points (U+0591–U+05C7, except the
--     punctuation sof pasuq U+05C3 and paseq U+05C0; maqaf becomes a space),
--   * final sigma written as σ.
-- English editions keep the 'english' configuration (stemming) unchanged.
-- The search API folds the query with the same function.
-- =============================================================================

create function library.fold_marks(t text) returns text
language sql immutable strict parallel safe
as $$
  select translate(
           regexp_replace(normalize(t, NFD),
             '[̀-֑ͯ-ׇֽֿׁׂׅׄ]', '', 'g'),
           'ς' || chr(1470), 'σ ')
$$;
grant execute on function library.fold_marks(text) to rlw_app;

drop index library.passage_tsv_idx;
alter table library.passage drop column tsv;
alter table library.passage add column tsv tsvector generated always as (
  to_tsvector(fts_config,
              case when fts_config = 'simple'::regconfig then library.fold_marks(text) else text end)
) stored;
create index passage_tsv_idx on library.passage using gin (tsv);
