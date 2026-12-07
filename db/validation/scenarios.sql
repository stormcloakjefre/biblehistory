-- =============================================================================
-- Phase 0 validation: does the source-location / citation model hold up?
--
-- Each scenario seeds a minimal fixture and asserts the behaviour the product
-- needs. Run with db/validation/run.sh (creates a throwaway database).
-- Any failed assertion aborts with ERROR.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset footer off
-- pg_temp.check()/rejects() raise NOTICE PASS or ERROR FAIL; \gset swallows their empty result row.

create function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL: %', label; end if;
  raise notice 'PASS: %', label;
end $$;

-- Expect a statement to be rejected.
create function pg_temp.rejects(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'PASS: % (rejected: %)', label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % — statement was accepted', label;
end $$;

-- ---------------------------------------------------------------- fixtures --
insert into core.app_user (id, email, display_name, role) values
  ('a0000000-0000-0000-0000-000000000001', 'reader@example.org', 'Reader A', 'owner'),
  ('b0000000-0000-0000-0000-000000000002', 'other@example.org',  'Reader B', 'member');

insert into library.bible_book (num, osis, name, testament) values (43, 'John', 'John', 'NT') on conflict (num) do nothing;

insert into library.person (id, name) values
  ('e0000000-0000-0000-0000-000000000001', 'Augustine of Hippo'),
  ('e0000000-0000-0000-0000-000000000002', 'John Gibb');

insert into library.work (id, title, kind, original_language, ref_scheme) values
  ('10000000-0000-0000-0000-000000000001', 'The Holy Bible', 'scripture', 'grc', 'osis'),
  ('10000000-0000-0000-0000-000000000002', 'Tractates on the Gospel of John', 'patristic', 'la', 'Aug.Tract.Io');
insert into library.work (id, title, kind, original_language, owner_user_id) values
  ('10000000-0000-0000-0000-000000000003', 'A scanned commentary (private import)', 'commentary', 'en',
   'a0000000-0000-0000-0000-000000000001');
insert into library.work_author values
  ('10000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001', 'certain', 1);

insert into library.edition (id, work_id, title, abbreviation, language, versification,
                             license_status, format, status, fts_config, rights_basis, rights_reviewed_at,
                             text_locked, license_name, license_url, attribution_text) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001',
   'King James Version', 'KJV', 'en', 'KJV', 'public_domain', 'structured', 'ready', 'english',
   'Public domain (outside the UK, where Crown letters patent apply)', now(), false, null, null, null),
  ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001',
   'World English Bible', 'WEB', 'en', 'KJV', 'public_domain', 'structured', 'ready', 'english',
   'Dedicated to the public domain; name is a trademark for unaltered copies only', now(), true, null, null, null),
  ('20000000-0000-0000-0000-00000000000c', '10000000-0000-0000-0000-000000000001',
   'SBL Greek New Testament', 'SBLGNT', 'grc', 'KJV', 'open_license', 'structured', 'ready',
   'library.simple_unaccent', 'CC BY 4.0', now(), false, 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/',
   'SBL Greek New Testament. Copyright © 2010 Society of Biblical Literature and Logos Bible Software. CC BY 4.0.');
insert into library.edition (id, work_id, title, abbreviation, language, series, volume,
                             publication_year, license_status, format, status, rights_basis, rights_reviewed_at) values
  ('20000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-000000000002',
   'Tractates on the Gospel of John (trans. Gibb)', 'NPNF1 7', 'en',
   'Nicene and Post-Nicene Fathers, Series 1', '7', 1888, 'public_domain', 'pdf_text', 'ready',
   'US public domain: published 1888; text from a scan of the printed volume', now());
insert into library.edition (id, work_id, owner_user_id, title, language, license_status, format, status, rights_basis) values
  ('20000000-0000-0000-0000-00000000000e', '10000000-0000-0000-0000-000000000003',
   'a0000000-0000-0000-0000-000000000001', 'Scanned commentary', 'en', 'personal_copy', 'pdf_scanned', 'ready',
   'Uploader states they own a physical copy; private to uploader');
insert into library.edition_contributor values
  ('20000000-0000-0000-0000-00000000000d', 'e0000000-0000-0000-0000-000000000002', 'translator', 1);

-- Bible structure: book → chapter → verse passages, canon_range per verse.
insert into library.section (id, edition_id, seq, kind, label, canon_ref) values
  ('30000000-0000-0000-0000-0000000000a2', '20000000-0000-0000-0000-00000000000a', 2, 'chapter', '2', 'John.2'),
  ('30000000-0000-0000-0000-0000000000a3', '20000000-0000-0000-0000-00000000000a', 3, 'chapter', '3', 'John.3'),
  ('30000000-0000-0000-0000-0000000000b3', '20000000-0000-0000-0000-00000000000b', 3, 'chapter', '3', 'John.3');

insert into library.passage (id, edition_id, section_id, seq, passage_key, kind, text, canon_ref, canon_range) values
  ('40000000-0000-0000-0000-00000000a225', '20000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', 2025, 'John.2.25', 'verse',
   'And needed not that any should testify of man: for he knew what was in man.', 'John.2.25',
   int4range(library.bible_ord(43::smallint,2,25), library.bible_ord(43::smallint,2,25), '[]')),
  ('40000000-0000-0000-0000-00000000a301', '20000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a3', 3001, 'John.3.1', 'verse',
   'There was a man of the Pharisees, named Nicodemus, a ruler of the Jews:', 'John.3.1',
   int4range(library.bible_ord(43::smallint,3,1), library.bible_ord(43::smallint,3,1), '[]')),
  ('40000000-0000-0000-0000-00000000a302', '20000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a3', 3002, 'John.3.2', 'verse',
   'The same came to Jesus by night, and said unto him, Rabbi, we know that thou art a teacher come from God:', 'John.3.2',
   int4range(library.bible_ord(43::smallint,3,2), library.bible_ord(43::smallint,3,2), '[]')),
  ('40000000-0000-0000-0000-00000000a303', '20000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a3', 3003, 'John.3.3', 'verse',
   'Jesus answered and said unto him, Verily, verily, I say unto thee, Except a man be born again, he cannot see the kingdom of God.', 'John.3.3',
   int4range(library.bible_ord(43::smallint,3,3), library.bible_ord(43::smallint,3,3), '[]')),
  ('40000000-0000-0000-0000-00000000a305', '20000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a3', 3005, 'John.3.5', 'verse',
   'Jesus answered, Verily, verily, I say unto thee, Except a man be born of water and of the Spirit, he cannot enter into the kingdom of God.', 'John.3.5',
   int4range(library.bible_ord(43::smallint,3,5), library.bible_ord(43::smallint,3,5), '[]')),
  ('40000000-0000-0000-0000-00000000b305', '20000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-0000000000b3', 3005, 'John.3.5', 'verse',
   'Jesus answered, "Most certainly I tell you, unless one is born of water and spirit, he can''t enter into God''s Kingdom.', 'John.3.5',
   int4range(library.bible_ord(43::smallint,3,5), library.bible_ord(43::smallint,3,5), '[]'));

-- Greek: NFC text; offsets are code points.
insert into library.passage (id, edition_id, seq, passage_key, kind, text, canon_ref, canon_range, fts_config) values
  ('40000000-0000-0000-0000-00000000c101', '20000000-0000-0000-0000-00000000000c', 1001, 'John.1.1', 'verse',
   normalize('Ἐν ἀρχῇ ἦν ὁ λόγος, καὶ ὁ λόγος ἦν πρὸς τὸν θεόν, καὶ θεὸς ἦν ὁ λόγος.', NFC), 'John.1.1',
   int4range(library.bible_ord(43::smallint,1,1), library.bible_ord(43::smallint,1,1), '[]'),
   'library.simple_unaccent');

-- Patristic text from a PDF: physical pages with printed labels, a paragraph
-- that crosses the page break between printed pp. 84 and 85.
insert into library.page (edition_id, page_index, page_label, text_origin) values
  ('20000000-0000-0000-0000-00000000000d', 95, '84', 'born_digital'),
  ('20000000-0000-0000-0000-00000000000d', 96, '85', 'born_digital');
insert into library.section (id, edition_id, seq, kind, label, title, canon_ref) values
  ('30000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-00000000000d', 12, 'tractate', 'XII',
   'Tractate XII. Chapter III. 6–21', 'Aug.Tract.Io.12');
insert into library.passage (id, edition_id, section_id, seq, passage_key, kind, text, canon_ref,
                             page_start, page_end, page_breaks) values
  ('40000000-0000-0000-0000-00000000d125', '20000000-0000-0000-0000-00000000000d', '30000000-0000-0000-0000-0000000000d1',
   12005, 'tr12.p5', 'paragraph',
   'There are two births: one of earth, the other of heaven; one of the flesh, the other of the Spirit; one of mortality, the other of eternity.',
   'Aug.Tract.Io.12.5', 95, 96, '[{"offset": 57, "page_index": 96}]');

-- Scanned PDF with OCR (private to user A), containing an OCR error "tbe".
insert into library.page (edition_id, page_index, page_label, text_origin, ocr_engine, ocr_mean_confidence) values
  ('20000000-0000-0000-0000-00000000000e', 11, null, 'ocr', 'tesseract-5', 0.81);
insert into library.passage (id, edition_id, seq, passage_key, kind, text, page_start, page_end,
                             ocr_confidence, text_status, geometry) values
  ('40000000-0000-0000-0000-00000000e001', '20000000-0000-0000-0000-00000000000e', 1, 'pg0011.b01', 'block',
   'To be born of water and of tbe Spirit is to be brought into the Church.', 11, 11, 0.74, 'ocr_unreviewed',
   '[{"page_index":11,"start":0,"end":71,"bbox":[72,140,451,14]}]');

-- ============================================================ scenarios ====
\echo
\echo '== S1  Bible range crossing a chapter boundary (John 2:25 – 3:2) =='
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact, prefix, suffix)
values ('50000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a',
        '40000000-0000-0000-0000-00000000a225', 51,
        '40000000-0000-0000-0000-00000000a302', 22,
        E'he knew what was in man.\nThere was a man of the Pharisees, named Nicodemus, a ruler of the Jews:\nThe same came to Jesus',
        'testify of man: for ', ' by night');
insert into study.highlight (id, user_id, anchor_id, comment)
values ('60000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001', 'Chapter division breaks the thought: Jesus knew "man" → "a man" named Nicodemus');
select pg_temp.check(
  (select canon_range = int4range(43002025, 43003003) from study.anchor where id = '50000000-0000-0000-0000-000000000001'),
  'anchor canon_range spans John 2:25–3:2') \gset
select pg_temp.rejects($$
  insert into study.anchor (user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
  values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a',
          '40000000-0000-0000-0000-00000000a301', 0, '40000000-0000-0000-0000-00000000a301', 9, 'Something')$$,
  'anchor whose exact text does not match the source') \gset
select pg_temp.rejects($$
  insert into study.anchor (user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
  values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a',
          '40000000-0000-0000-0000-00000000a302', 0, '40000000-0000-0000-0000-00000000a301', 5, 'x')$$,
  'anchor with start after end') \gset

\echo
\echo '== S2  Cross-edition: everything the user has touching John 3:5, in any translation =='
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
values ('50000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a',
        '40000000-0000-0000-0000-00000000a303', 0, '40000000-0000-0000-0000-00000000a305', 138,
        E'Jesus answered and said unto him, Verily, verily, I say unto thee, Except a man be born again, he cannot see the kingdom of God.\nJesus answered, Verily, verily, I say unto thee, Except a man be born of water and of the Spirit, he cannot enter into the kingdom of God.');
insert into study.bookmark (id, user_id, anchor_id, title, note)
values ('70000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000002', 'New birth dialogue', 'Compare "again"/"from above" (ἄνωθεν)');
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
values ('50000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b',
        '40000000-0000-0000-0000-00000000b305', 58, '40000000-0000-0000-0000-00000000b305', 82, 'born of water and spirit');
insert into study.highlight (user_id, anchor_id) values ('a0000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000003');

select e.abbreviation, a.exact, coalesce(b.title, 'highlight') as object
  from study.anchor a join library.edition e on e.id = a.edition_id
  left join study.bookmark b on b.anchor_id = a.id
 where a.canon_range && int4range(library.bible_ord(43::smallint,3,5), library.bible_ord(43::smallint,3,5), '[]')
 order by e.abbreviation;
select pg_temp.check(
  (select count(*) = 2 from study.anchor
    where canon_range && int4range(43003005, 43003005, '[]')),
  'John 3:5 query finds the KJV bookmark (3:3–5) and WEB highlight, not the 2:25–3:2 highlight') \gset
select pg_temp.rejects($$
  insert into study.anchor (user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
  values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a',
          '40000000-0000-0000-0000-00000000b305', 0, '40000000-0000-0000-0000-00000000b305', 5, 'Jesus')$$,
  'anchor claiming a WEB passage belongs to the KJV edition (anchor trigger)') \gset
select pg_temp.rejects($$
  insert into study.reading_position (user_id, edition_id, passage_id)
  values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a',
          '40000000-0000-0000-0000-00000000b305')$$,
  'reading position pairing KJV edition with a WEB passage (composite FK, no trigger involved)') \gset

\echo
\echo '== S3  Patristic quotation crossing a printed page break → "NPNF1 7:84–85" =='
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
values ('50000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000d',
        '40000000-0000-0000-0000-00000000d125', 0, '40000000-0000-0000-0000-00000000d125', 99,
        'There are two births: one of earth, the other of heaven; one of the flesh, the other of the Spirit;');
insert into writing.citation (id, user_id, anchor_id, kind, quoted_text)
values ('80000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000004', 'quotation',
        'There are two births: one of earth, the other of heaven; one of the flesh, the other of the Spirit;');

-- The data a citation formatter needs, derived (never typed in):
with a as (select * from study.anchor where id = '50000000-0000-0000-0000-000000000004'),
pages as (
  select a.id,
    (select coalesce(max((b->>'page_index')::int), p.page_start) from jsonb_array_elements(p.page_breaks) b
      where (b->>'offset')::int <= a.start_offset) as first_page,
    (select coalesce(max((b->>'page_index')::int), p.page_start) from jsonb_array_elements(q.page_breaks) b
      where (b->>'offset')::int < a.end_offset) as last_page
  from a join library.passage p on p.id = a.start_passage_id join library.passage q on q.id = a.end_passage_id)
select pr.name as author, w.title, p.canon_ref as work_ref,
       e.abbreviation || ':' || fp.page_label ||
         case when lp.page_label <> fp.page_label then '–' || lp.page_label else '' end as locator,
       ec.role || ' ' || tr.name as translator
  from a join pages on pages.id = a.id
  join library.passage p on p.id = a.start_passage_id
  join library.edition e on e.id = a.edition_id
  join library.work w on w.id = e.work_id
  join library.work_author wa on wa.work_id = w.id join library.person pr on pr.id = wa.person_id
  join library.edition_contributor ec on ec.edition_id = e.id join library.person tr on tr.id = ec.person_id
  join library.page fp on fp.edition_id = e.id and fp.page_index = pages.first_page
  join library.page lp on lp.edition_id = e.id and lp.page_index = pages.last_page
\gset cite_
\echo 'Formatted:' :cite_author, :cite_title :cite_work_ref (:cite_locator), :cite_translator
select pg_temp.check(:'cite_locator' = 'NPNF1 7:84–85', 'page locator derived from page_breaks = NPNF1 7:84–85') \gset

\echo
\echo '== S4  OCR correction: annotations never silently drift =='
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact, prefix, suffix)
values ('50000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000e',
        '40000000-0000-0000-0000-00000000e001', 47, '40000000-0000-0000-0000-00000000e001', 70,
        'brought into the Church', 'Spirit is to be ', '.');
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
values ('50000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000e',
        '40000000-0000-0000-0000-00000000e001', 24, '40000000-0000-0000-0000-00000000e001', 34, 'of tbe Spi');

-- User corrects the OCR: "tbe" → "the" AND the line had a missing word "fully" inserted earlier,
-- shifting offsets of everything after it.
set app.text_change_reason = 'ocr_correction';
set app.user_id = 'a0000000-0000-0000-0000-000000000001';
update library.passage
   set text = 'To be fully born of water and of the Spirit is to be brought into the Church.',
       text_status = 'user_corrected'
 where id = '40000000-0000-0000-0000-00000000e001';
reset app.text_change_reason; reset app.user_id;

select pg_temp.check((select text_version = 2 from library.passage where id = '40000000-0000-0000-0000-00000000e001'),
  'passage text_version bumped to 2') \gset
select pg_temp.check((select count(*) = 1 and bool_and(text like '%tbe%' and reason = 'ocr_correction')
                        from library.passage_revision where passage_id = '40000000-0000-0000-0000-00000000e001'),
  'original OCR text preserved in passage_revision') \gset
select pg_temp.check((select count(*) = 2 from study.anchor_drift), 'both anchors on the passage reported as drifted') \gset

-- The re-anchoring job (app code; simulated here): find exact (+prefix/suffix) in the new text.
update study.anchor a
   set start_offset = strpos(p.text, a.exact) - 1,
       end_offset   = strpos(p.text, a.exact) - 1 + char_length(a.exact),
       status = 'reanchored'
  from library.passage p
 where p.id = a.start_passage_id and a.start_passage_id = a.end_passage_id
   and a.id in (select anchor_id from study.anchor_drift)
   and (length(p.text) - length(replace(p.text, a.exact, ''))) / greatest(length(a.exact),1) = 1;  -- unique match only
update study.anchor set status = 'needs_review'
 where id in (select anchor_id from study.anchor_drift) and status = 'ok';

select id, status, start_offset, exact from study.anchor
 where edition_id = '20000000-0000-0000-0000-00000000000e' order by id;
select pg_temp.check((select status = 'reanchored' and start_offset = 53
                        from study.anchor where id = '50000000-0000-0000-0000-000000000005'),
  'unchanged quote re-anchored to its shifted position (47 → 53)') \gset
select pg_temp.check((select status = 'needs_review' from study.anchor where id = '50000000-0000-0000-0000-000000000006'),
  'anchor over corrected words flagged needs_review, not silently moved') \gset

\echo
\echo '== S5  Citation survives project reorganisation and moving text between documents =='
insert into writing.project (id, user_id, title, kind) values
  ('90000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'The Church and the New Birth', 'sermon_series'),
  ('90000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'The Theology of New Birth (book)', 'book');
insert into writing.document (id, user_id, kind, title, status, content) values
  ('91000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'sermon', 'Born of the Spirit', 'drafting',
   '{"type":"doc","content":[{"type":"paragraph","attrs":{"id":"blk-1"},"content":[
      {"type":"text","text":"Augustine speaks of two births."},
      {"type":"citation","attrs":{"citationId":"80000000-0000-0000-0000-000000000001"}}]}]}'),
  ('91000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'chapter', 'Chapter 1', 'drafting',
   '{"type":"doc","content":[]}');
insert into writing.project_item (user_id, project_id, sort_key, document_id) values
  ('a0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', 'a0', '91000000-0000-0000-0000-000000000001');
insert into writing.document_citation values ('91000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', 1);

-- Reorganise: sermon moved to the book project, and its paragraph moved into Chapter 1.
update writing.project_item set project_id = '90000000-0000-0000-0000-000000000002'
 where document_id = '91000000-0000-0000-0000-000000000001';
update writing.document d set content = jsonb_set(d.content, '{content}', s.content->'content'), version = d.version + 1
  from writing.document s
 where d.id = '91000000-0000-0000-0000-000000000002' and s.id = '91000000-0000-0000-0000-000000000001';
update writing.document set content = '{"type":"doc","content":[]}', version = version + 1
 where id = '91000000-0000-0000-0000-000000000001';
-- save hook rebuilds the derived citation index from content:
delete from writing.document_citation where document_id in
  ('91000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002');
insert into writing.document_citation (document_id, citation_id, occurrences)
select d.id, (n->'attrs'->>'citationId')::uuid, count(*)
  from writing.document d,
       jsonb_path_query(d.content, 'strict $.**? (@.type == "citation")') n
 where d.user_id = 'a0000000-0000-0000-0000-000000000001'
 group by 1, 2;

select d.title as now_in_document, e.abbreviation, p.passage_key, a.start_offset, a.end_offset
  from writing.document_citation dc
  join writing.document d on d.id = dc.document_id
  join writing.citation c on c.id = dc.citation_id
  join study.anchor a on a.id = c.anchor_id
  join library.passage p on p.id = a.start_passage_id
  join library.edition e on e.id = a.edition_id;
select pg_temp.check(
  (select dc.document_id = '91000000-0000-0000-0000-000000000002'
          and study.resolve_text(a.edition_id, a.start_passage_id, a.start_offset, a.end_passage_id, a.end_offset) = c.quoted_text
     from writing.document_citation dc join writing.citation c on c.id = dc.citation_id
     join study.anchor a on a.id = c.anchor_id),
  'citation now indexed under Chapter 1 and still resolves to the exact source words') \gset

\echo
\echo '== S6  One note and one bookmark reused across projects without copying =='
insert into writing.document (id, user_id, kind, note_kind, title, content_text) values
  ('91000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'note', 'connection',
   'Water and Spirit / baptismal reading', 'Augustine reads John 3:5 sacramentally; compare Tertullian De Baptismo.');
insert into writing.project_item (user_id, project_id, sort_key, role, document_id) values
  ('a0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', 'b0', 'research', '91000000-0000-0000-0000-000000000003'),
  ('a0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000002', 'b0', 'research', '91000000-0000-0000-0000-000000000003');
insert into writing.project_item (user_id, project_id, sort_key, role, bookmark_id) values
  ('a0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', 'c0', 'research', '70000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000002', 'c0', 'research', '70000000-0000-0000-0000-000000000001');
select pg_temp.check((select count(distinct project_id) = 2 from writing.project_item
                       where document_id = '91000000-0000-0000-0000-000000000003'),
  'one note row, listed in two projects') \gset
select pg_temp.rejects($$
  insert into writing.project_item (user_id, project_id, sort_key, document_id, bookmark_id)
  values ('a0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', 'z', '91000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000001')$$,
  'project item pointing at two things at once (exclusive arc)') \gset

\echo
\echo '== S7  Citation verification is invalidated when the source text changes =='
update writing.citation c
   set verification = 'verified', verified_at = now(),
       verified_against_hash = sha256(convert_to(study.resolve_text(a.edition_id, a.start_passage_id, a.start_offset,
                                                                    a.end_passage_id, a.end_offset), 'UTF8'))
  from study.anchor a where a.id = c.anchor_id and c.id = '80000000-0000-0000-0000-000000000001';
-- someone fixes a transcription error in the NPNF paragraph
update library.passage set text = replace(text, 'one of earth', 'one of the earth')
 where id = '40000000-0000-0000-0000-00000000d125';
select pg_temp.check(
  (select c.verified_against_hash <> sha256(convert_to(coalesce(study.resolve_text(a.edition_id, a.start_passage_id,
             a.start_offset, a.end_passage_id, a.end_offset), ''), 'UTF8'))
     from writing.citation c join study.anchor a on a.id = c.anchor_id
    where c.id = '80000000-0000-0000-0000-000000000001'),
  'verified citation detected as stale after source change (→ needs_verification)') \gset
update library.passage set text = replace(text, 'one of the earth', 'one of earth')
 where id = '40000000-0000-0000-0000-00000000d125';

\echo
\echo '== S8  Search: passages, annotations, notes; fuzzy titles =='
select e.abbreviation, p.passage_key, ts_headline(p.fts_config, p.text, q, 'MaxFragments=1') as hit
  from library.passage p join library.edition e on e.id = p.edition_id,
       websearch_to_tsquery('english', 'born water spirit') q
 where p.tsv @@ q order by ts_rank(p.tsv, q) desc;
select pg_temp.check(
  (select count(*) >= 3 from library.passage p where p.tsv @@ websearch_to_tsquery('english', 'born water spirit')),
  'full-text finds John 3:5 in KJV and WEB and the OCR commentary') \gset
select pg_temp.check(
  (select count(*) = 1 from library.passage
    where tsv @@ to_tsquery('library.simple_unaccent', unaccent('λογος & θεος'))),
  'accent-insensitive Greek search (λογος matches λόγος)') \gset
select pg_temp.check(
  (select count(*) = 1 from study.highlight h join study.anchor a on a.id = h.anchor_id
    where to_tsvector('english', a.exact || ' ' || coalesce(h.comment, '')) @@ websearch_to_tsquery('english', 'Nicodemus chapter')),
  'search across highlighted text + highlight comments') \gset
select pg_temp.check(
  (select count(*) = 1 from library.passage where text % 'Nicodemvs' or word_similarity('Nicodemvs', text) > 0.6),
  'trigram fuzzy match for a misspelling (Nicodemvs)') \gset

\echo
\echo '== S9  Greek: offsets are code points over NFC text =='
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
values ('50000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000c',
        '40000000-0000-0000-0000-00000000c101', 13, '40000000-0000-0000-0000-00000000c101', 18, 'λόγος');
select pg_temp.check(true, 'anchor on "λόγος" at code points 13–18 accepted') \gset
select pg_temp.rejects($$
  insert into library.passage (edition_id, seq, passage_key, kind, text)
  values ('20000000-0000-0000-0000-00000000000c', 1002, 'John.1.2', 'verse', normalize('οὗτος ἦν', NFD))$$,
  'decomposed (NFD) text rejected at the door') \gset

\echo
\echo '== S10 AI evidence: quotes are machine-checked against the anchored text =='
insert into ai.conversation (id, user_id, project_id, title)
values ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        '90000000-0000-0000-0000-000000000001', 'How did Augustine read John 3:5?');
insert into ai.message (id, conversation_id, role, content, provider, model) values
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'assistant',
   'Augustine distinguishes "two births" [1]. He also says baptism is a "second circumcision" [2].', 'any', 'any');
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact, origin)
values ('50000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000d',
        '40000000-0000-0000-0000-00000000d125', 0, '40000000-0000-0000-0000-00000000d125', 140,
        'There are two births: one of earth, the other of heaven; one of the flesh, the other of the Spirit; one of mortality, the other of eternity.', 'ai');
insert into ai.evidence (message_id, marker, use_kind, anchor_id, quote) values
  ('a2000000-0000-0000-0000-000000000001', 1, 'quotation', '50000000-0000-0000-0000-00000000000a', 'two births'),
  ('a2000000-0000-0000-0000-000000000001', 2, 'quotation', '50000000-0000-0000-0000-00000000000a', 'second circumcision');
-- server-side verification pass
update ai.evidence ev set quote_verified = strpos(
    study.resolve_text(a.edition_id, a.start_passage_id, a.start_offset, a.end_passage_id, a.end_offset), ev.quote) > 0
  from study.anchor a where a.id = ev.anchor_id;
select marker, quote, quote_verified from ai.evidence order by marker;
select pg_temp.check((select quote_verified from ai.evidence where marker = 1), 'genuine quote verified') \gset
select pg_temp.check((select not quote_verified from ai.evidence where marker = 2),
  'fabricated quote ("second circumcision") caught — UI must show it as unsupported') \gset

\echo
\echo '== S11 Semantic retrieval maps back to exact passages (pgvector, per-model index) =='
insert into ai.embedding_model (provider, model, dimensions) values ('test', 'toy-3d', 3)
  returning id as toy \gset
insert into ai.library_chunk (id, edition_id, start_passage_id, end_passage_id, text, content_hash, chunker_version) values
  ('a3000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000a303',
   '40000000-0000-0000-0000-00000000a305', 'John 3:3-5 …', '\x00', 'v1'),
  ('a3000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-00000000000d', '40000000-0000-0000-0000-00000000d125',
   '40000000-0000-0000-0000-00000000d125', 'Two births …', '\x00', 'v1');
insert into ai.library_chunk_embedding values
  ('a3000000-0000-0000-0000-000000000001', :toy, '[0.9,0.1,0.0]'),
  ('a3000000-0000-0000-0000-000000000002', :toy, '[0.1,0.9,0.2]');
create index on ai.library_chunk_embedding using hnsw ((embedding::vector(3)) vector_cosine_ops) where model_id = :toy;
select e.abbreviation, s.passage_key || ' … ' || t.passage_key as passages,
       round((ce.embedding::vector(3) <=> '[0.2,0.8,0.1]')::numeric, 3) as distance
  from ai.library_chunk_embedding ce join ai.library_chunk c on c.id = ce.chunk_id
  join library.edition e on e.id = c.edition_id
  join library.passage s on s.id = c.start_passage_id join library.passage t on t.id = c.end_passage_id
 where ce.model_id = :toy order by ce.embedding::vector(3) <=> '[0.2,0.8,0.1]' limit 2;
select pg_temp.check(
  (select c.start_passage_id = '40000000-0000-0000-0000-00000000d125'
     from ai.library_chunk_embedding ce join ai.library_chunk c on c.id = ce.chunk_id
    where ce.model_id = :toy order by ce.embedding::vector(3) <=> '[0.2,0.8,0.1]' limit 1),
  'nearest chunk resolves to Augustine Tract. 12.5 passage') \gset

\echo
\echo '== S12 Row-level security: private imports and annotations stay private =='
create role app login;
grant usage on schema core, library, study, writing, ai to app;
grant select, insert, update, delete on all tables in schema core, library, study, writing, ai to app;
grant execute on all functions in schema core, library, study to app;
set role app;
set app.user_id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) = 0 from study.highlight), 'user B sees none of user A''s highlights') \gset
select pg_temp.check((select count(*) = 0 from library.passage where edition_id = '20000000-0000-0000-0000-00000000000e'),
  'user B cannot read user A''s private scanned import') \gset
select pg_temp.check((select count(*) > 0 from library.passage where edition_id = '20000000-0000-0000-0000-00000000000a'),
  'user B can read the shared public-domain KJV') \gset
set app.user_id = 'a0000000-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) = 2 from study.highlight), 'user A sees own highlights') \gset
reset role; reset app.user_id;

\echo
\echo '== S13 Reading position: one row per user per edition, resumable =='
insert into study.reading_position (user_id, edition_id, passage_id, char_offset)
values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000a302', 0)
on conflict (user_id, edition_id) do update set passage_id = excluded.passage_id, updated_at = now();
insert into study.reading_position (user_id, edition_id, passage_id, char_offset)
values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000a305', 40)
on conflict (user_id, edition_id) do update set passage_id = excluded.passage_id, char_offset = excluded.char_offset, updated_at = now();
select pg_temp.check(
  (select passage_key = 'John.3.5' from study.reading_position r join library.passage p on p.id = r.passage_id
    where r.user_id = 'a0000000-0000-0000-0000-000000000001' and r.edition_id = '20000000-0000-0000-0000-00000000000a'),
  'resume position is John 3:5 (upsert, not duplicated)') \gset

\echo
\echo '== S14 Offline sync: a device catches up from its last rev, including deletes =='
select coalesce(max(rev), 0) as device_rev from core.change_log
 where user_id = 'a0000000-0000-0000-0000-000000000001' \gset
-- meanwhile, on another device: a new note, an edited bookmark, a deleted project item
insert into writing.document (id, user_id, kind, note_kind, title) values
  ('91000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'note', 'question', 'Is "water" baptism here?');
update study.bookmark set title = 'New birth dialogue (Jn 3:3–5)' where id = '70000000-0000-0000-0000-000000000001';
delete from writing.project_item where bookmark_id = '70000000-0000-0000-0000-000000000001'
   and project_id = '90000000-0000-0000-0000-000000000002';
-- another user's activity must never reach this device
insert into writing.document (user_id, kind, title) values ('b0000000-0000-0000-0000-000000000002', 'note', 'B''s note');

select table_name, op, count(*) from core.change_log
 where user_id = 'a0000000-0000-0000-0000-000000000001' and rev > :device_rev
 group by 1, 2 order by 1, 2;
select pg_temp.check(
  (select array_agg(table_name || ':' || op order by table_name) =
          array['study.bookmark:U', 'writing.document:I', 'writing.project_item:D']
     from (select distinct table_name, op from core.change_log
            where user_id = 'a0000000-0000-0000-0000-000000000001' and rev > :device_rev) c),
  'pull since last rev returns exactly: new note, edited bookmark, deleted project item') \gset
set role app;
set app.user_id = 'a0000000-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) = 0 from core.change_log where user_id <> 'a0000000-0000-0000-0000-000000000001'),
  'change log is row-level secured: other users'' changes are invisible') \gset
reset role; reset app.user_id;

\echo
\echo '== S15 Highlight made offline on a downloaded copy that was corrected meanwhile =='
-- Device downloaded the scanned edition at passage text_version 1 ("…of tbe Spirit…").
-- The server copy has since been corrected to version 2 (S4). The device now uploads
-- a highlight it made offline against version 1.
insert into study.anchor (id, user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset,
                          exact, start_text_version, end_text_version)
values ('50000000-0000-0000-0000-00000000000f', 'a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000e',
        '40000000-0000-0000-0000-00000000e001', 6, '40000000-0000-0000-0000-00000000e001', 19,
        'born of water', 1, 1);
select pg_temp.check(true, 'offline highlight against an outdated text version is accepted, not lost') \gset
select pg_temp.check((select status = 'needs_review' from study.anchor where id = '50000000-0000-0000-0000-00000000000f'),
  '…and flagged needs_review rather than trusted') \gset
-- the regular re-anchoring job then finds the unchanged words in the corrected text
update study.anchor a
   set start_offset = strpos(p.text, a.exact) - 1, end_offset = strpos(p.text, a.exact) - 1 + char_length(a.exact),
       status = 'reanchored'
  from library.passage p
 where a.id = '50000000-0000-0000-0000-00000000000f' and p.id = a.start_passage_id;
select pg_temp.check((select status = 'reanchored' and start_offset = 12 and start_text_version = 2
                        from study.anchor where id = '50000000-0000-0000-0000-00000000000f'),
  're-anchoring moves it onto the same words in the corrected text (offset 6 → 12, version 1 → 2)') \gset
select pg_temp.rejects($$
  insert into study.anchor (user_id, edition_id, start_passage_id, start_offset, end_passage_id, end_offset, exact)
  values ('a0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000e',
          '40000000-0000-0000-0000-00000000e001', 6, '40000000-0000-0000-0000-00000000e001', 19, 'born of rater')$$,
  'an up-to-date anchor with wrong text is still rejected') \gset

\echo
\echo '== S16 Rights rules are enforced by the database =='
select pg_temp.rejects($$
  insert into library.edition (work_id, title, language, license_status, format, rights_basis, rights_reviewed_at)
  values ('10000000-0000-0000-0000-000000000001', 'ESV', 'en', 'personal_copy', 'structured', 'I own a copy', now())$$,
  'a personal copy can never be put in the shared library (visible to all users)') \gset
select pg_temp.rejects($$
  insert into library.edition (work_id, title, language, license_status, format, rights_basis, rights_reviewed_at)
  values ('10000000-0000-0000-0000-000000000001', 'Some PD Bible', 'en', 'public_domain', 'structured', 'PD', null)$$,
  'a public-domain text is not shared until its rights have been reviewed') \gset
select pg_temp.rejects($$
  insert into library.edition (work_id, owner_user_id, title, language, license_status, format, rights_basis)
  values ('10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'BY text', 'grc',
          'open_license', 'structured', 'CC BY 4.0')$$,
  'an open-licence text without attribution and licence link is rejected') \gset
select pg_temp.rejects($$
  insert into library.edition (work_id, owner_user_id, title, language, license_status, format, status)
  values ('10000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'Upload', 'en',
          'personal_copy', 'pdf_text', 'ready')$$,
  'an upload cannot become readable without stating its rights basis') \gset
select pg_temp.rejects($$
  update library.passage set text = replace(text, 'Most certainly', 'Truly')
   where id = '40000000-0000-0000-0000-00000000b305'$$,
  'the WEB text cannot be altered (trademark: unaltered copies only)') \gset
set app.text_change_reason = 'reingest';
update library.passage set text = text where id = '40000000-0000-0000-0000-00000000b305';
reset app.text_change_reason;
select pg_temp.check(true, 're-import from the official source is still possible') \gset
select e.abbreviation, e.attribution_text
  from library.edition e
 where e.license_status = 'open_license' and e.id in (select edition_id from study.anchor);
select pg_temp.check(
  (select count(*) = 1 from library.edition where license_status = 'open_license' and attribution_text like '%Copyright%'),
  'open-licence editions carry a credit line that exports and citations can print') \gset

\echo
\echo '== S17 AI routing: free tier first, then Haiku within the user''s monthly limit =='
insert into ai.provider (id, api, model, priority, is_free, max_request_tokens, input_usd_per_mtok, output_usd_per_mtok) values
  ('groq-free',    'openai-compatible', 'gpt-oss-120b',     1, true,  8000, 0,    0),
  ('claude-haiku', 'anthropic',         'claude-haiku-5-5', 2, false, null, 0.10, 0.50)
on conflict (id) do update set api = excluded.api, model = excluded.model, priority = excluded.priority,
  is_free = excluded.is_free, max_request_tokens = excluded.max_request_tokens,
  input_usd_per_mtok = excluded.input_usd_per_mtok, output_usd_per_mtok = excluded.output_usd_per_mtok;
insert into ai.budget (user_id, monthly_limit_usd) values
  ('a0000000-0000-0000-0000-000000000001', 2.00),
  ('b0000000-0000-0000-0000-000000000002', 0.00);
select pg_temp.check(ai.route('a0000000-0000-0000-0000-000000000001', 5000, 1000) = 'groq-free',
  'everyday question (6k tokens) → Groq free tier') \gset
select pg_temp.check(ai.route('a0000000-0000-0000-0000-000000000001', 20000, 1500) = 'claude-haiku',
  'question too big for the free tier''s per-minute cap → Haiku') \gset
update ai.provider set blocked_until = now() + interval '1 minute' where id = 'groq-free';   -- Groq answered 429
select pg_temp.check(ai.route('a0000000-0000-0000-0000-000000000001', 5000, 1000) = 'claude-haiku',
  'free tier rate-limited → falls through to Haiku') \gset
select pg_temp.check(ai.route('b0000000-0000-0000-0000-000000000002', 5000, 1000) is null,
  'user with a $0 paid limit gets "limit reached" instead of a paid call') \gset
insert into ai.usage (user_id, provider_id, model, input_tokens, output_tokens, cost_usd, outcome)
values ('a0000000-0000-0000-0000-000000000001', 'claude-haiku', 'claude-haiku-5-5', 0, 0, 1.999, 'ok');
select pg_temp.check(ai.route('a0000000-0000-0000-0000-000000000001', 20000, 1500) is null,
  'monthly limit nearly used up ($1.999 of $2) → next paid call refused') \gset
update ai.provider set blocked_until = null where id = 'groq-free';
select pg_temp.check(ai.route('a0000000-0000-0000-0000-000000000001', 5000, 1000) = 'groq-free',
  '…while free-tier questions keep working once Groq''s minute resets') \gset
set role app;
set app.user_id = 'b0000000-0000-0000-0000-000000000002';
update ai.budget set monthly_limit_usd = 100 where user_id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check((select monthly_limit_usd = 0 from ai.budget where user_id = 'b0000000-0000-0000-0000-000000000002'),
  'a member can read but not raise their own AI limit (update silently matches no rows)') \gset
select pg_temp.check((select count(*) = 0 from ai.usage), 'a member cannot see anyone else''s AI usage') \gset
select pg_temp.check((select count(*) = 1 from core.app_user), 'a member sees only their own user record') \gset
set app.user_id = 'a0000000-0000-0000-0000-000000000001';
update ai.budget set monthly_limit_usd = 1.00 where user_id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) = 2 from core.app_user), 'the owner sees all users') \gset
reset role; reset app.user_id;
select pg_temp.check((select monthly_limit_usd = 1.00 from ai.budget where user_id = 'b0000000-0000-0000-0000-000000000002'),
  'the owner can set a member''s monthly limit') \gset

\echo
\echo 'ALL SCENARIOS PASSED'
