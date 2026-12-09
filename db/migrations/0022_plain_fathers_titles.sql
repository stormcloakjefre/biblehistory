-- =============================================================================
-- Migration 0022: plain titles for the Church Fathers volumes.
--
-- The Schaff volumes were titled with their series and number in front
-- ("ANF 4: Fathers of the Third Century …"). The series and volume are kept
-- in their own columns and the abbreviation, so the title is now just the
-- title. New imports take the catalogue's plain titles; this brings the
-- volumes already imported into line.
-- =============================================================================

update library.edition
   set title = regexp_replace(title, '^(ANF|NPNF¹|NPNF²) [0-9]+: ', '')
 where catalogue_key ~ '^(anf|npnf[12])-'
   and title ~ '^(ANF|NPNF¹|NPNF²) [0-9]+: ';

update library.edition
   set title = 'Cyril of Jerusalem, Gregory Nazianzen: Catechetical Lectures, Orations and Letters'
 where catalogue_key = 'npnf2-07';
