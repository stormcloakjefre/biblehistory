-- =============================================================================
-- Migration 0023: library shelves.
--
-- Each catalogue edition stands on a shelf ('Church History', 'Ante-Nicene
-- Fathers' …) chosen in the importer's shelves.ts and written by the importer
-- on every run. Uploads have none: they stand on the owner's own shelf.
-- =============================================================================

alter table library.edition add column shelf text;
