-- =============================================================================
-- Migration 0024: versification mapping.
--
-- A passage's canon_range is in its own edition's numbering: Psalm 22 in the
-- Septuagint is Psalm 23 in English Bibles, and the Hebrew Bible counts psalm
-- titles as verse 1. Comparing ranges across editions (the Passage Guide,
-- parallel editions, cross-references, commentary that cites a verse) needs
-- one numbering, so every passage also carries kjv_range: the same verses in
-- the English (KJV) numbering that cross-references and commentators use.
--
-- The mapping is a set of shift rules loaded by the importer from SIL's
-- Paratext versification files (`import versification`). Without them,
-- kjv_range equals canon_range, which is right for every KJV-numbered Bible.
-- =============================================================================

create table library.versification_rule (
  dataset    text not null references library.dataset on delete cascade,
  scheme     text not null,                   -- edition.versification: 'MT', 'LXX'
  native     int4range not null,              -- verses in the scheme's own numbering
  kjv_start  integer not null,                -- lower(native) in English numbering; the rest follow
  primary key (scheme, native),
  exclude using gist (scheme with =, native with &&)
);
grant select on library.versification_rule to rlw_app;

-- One verse in English numbering. KJV (and unknown) numbering is left as is.
create function library.kjv_ord(p_scheme text, p_ord integer) returns integer
language sql stable set search_path = library, pg_temp as $$
  select coalesce(
    (select r.kjv_start + (p_ord - lower(r.native))
       from versification_rule r
      where r.scheme = p_scheme and r.native @> p_ord),
    p_ord)
$$;

-- A run of verses in English numbering: its first and last verse mapped.
-- (A run that a scheme splits across chapters keeps both ends.)
create function library.kjv_range(p_scheme text, p_range int4range) returns int4range
language sql stable set search_path = library, pg_temp as $$
  select case
    when p_range is null or isempty(p_range) then p_range
    when p_scheme is null or p_scheme not in (select scheme from versification_rule) then p_range
    else (select int4range(least(a, b), greatest(a, b), '[]')
            from (select kjv_ord(p_scheme, lower(p_range)) as a,
                         kjv_ord(p_scheme, upper(p_range) - 1) as b) x)
  end
$$;

alter table library.passage add column kjv_range int4range;

create function library.set_kjv_range() returns trigger
language plpgsql security definer set search_path = library, pg_temp as $$
begin
  new.kjv_range := kjv_range((select versification from edition where id = new.edition_id),
                             new.canon_range);
  return new;
end $$;
create trigger passage_kjv_range before insert or update of canon_range on library.passage
  for each row execute function library.set_kjv_range();

-- After the rules change: renumber the passages of the schemes they cover
-- (and of schemes that lost their rules). Returns how many changed.
create function library.renumber_passages() returns bigint
language sql security definer set search_path = library, pg_temp as $$
  with changed as (
    update passage p
       set kjv_range = kjv_range(e.versification, p.canon_range)
      from edition e
     where e.id = p.edition_id and p.canon_range is not null
       and p.kjv_range is distinct from kjv_range(e.versification, p.canon_range)
    returning 1)
  select count(*) from changed
$$;
revoke execute on function library.renumber_passages() from public;

update library.passage set kjv_range = canon_range where canon_range is not null;
create index passage_kjv_range_idx on library.passage using gist (kjv_range);
