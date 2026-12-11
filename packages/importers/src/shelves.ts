/**
 * The library's shelves: which one each catalogue entry stands on, and which
 * multi-volume series it belongs to (shown as one stack). Kept here, apart
 * from the entries, so the arrangement can be read and changed in one place.
 * The importer writes both onto the edition on every run, so a change here
 * reaches books already imported without importing them again.
 */
import type { CatalogueEntry } from './catalogue.ts';

/** Shelves in the order the library shows them. */
export const SHELF_ORDER = [
  'Scripture',
  'Ante-Nicene Fathers',
  'Nicene and Later Fathers',
  'Reformation and Puritans',
  'Church History',
  'Commentaries',
  'Theology',
  'Devotional and Sermons',
  'Biography and Missions',
  'Revival and Pentecostal',
] as const;
export type Shelf = (typeof SHELF_ORDER)[number];

const ANTE_NICENE = /^(anf-|pg-(didache|apostolic-fathers|clement-alex|origen|hippolytus))/;
const LATER_FATHERS = /^(npnf[12]-|pg-(augustine|chrysostom|boethius))/;
const REFORMATION =
  /^pg-(hus|luther|melanchthon|calvin|latimer|knox|foxe|rutherford|baxter|charnock)-/;
const HISTORY =
  /^(schaff-|ia-(gwatkin|ramsay)|pg-(gwatkin|josephus|beaven|forbes|newman|daubigne|lindsay))/;
const BIOGRAPHY =
  /^(pg-muller-narrative|pg-taylor-retrospect|pg-edwards-brainerd|pg-ryle-whitefield|(pg-)?bunyan-grace|pg-(carey|bonar|paton|goforth|carmichael|smith|aloe|judson|gilmour|livingstone|chalmers|yonge|adams|moravians)-)/;
const REVIVAL =
  /^(ia-(wigglesworth|simpson|mcpherson)|pg-simpson-days|pg-(whitefield|hood|tyerman|fox)-|finney-|ia-(cartwright|etter|gordon|bosworth|montgomery|dowie|stead|morgan|welsh))/;
const THEOLOGY =
  /^(edwards-affections|owen-|(pg-)?torrey-(work-)?holy-spirit|torrey-work-holy-spirit|pg-torrey-fundamentals|ryle-holiness|pg-ryle-(practical|cross)|pg-moody-sovereign-grace)/;

export function shelfOf(e: CatalogueEntry): Shelf {
  if (e.work.kind === 'scripture') return 'Scripture';
  if (ANTE_NICENE.test(e.key)) return 'Ante-Nicene Fathers';
  if (LATER_FATHERS.test(e.key)) return 'Nicene and Later Fathers';
  if (REFORMATION.test(e.key)) return 'Reformation and Puritans';
  if (HISTORY.test(e.key)) return 'Church History';
  if (e.work.kind === 'commentary') return 'Commentaries';
  if (BIOGRAPHY.test(e.key)) return 'Biography and Missions';
  if (REVIVAL.test(e.key)) return 'Revival and Pentecostal';
  if (THEOLOGY.test(e.key)) return 'Theology';
  return 'Devotional and Sermons';
}

/** Multi-volume works without a series of their own: [key prefix, series]. */
const SERIES: [RegExp, string][] = [
  [/^henry-mhc/, "Matthew Henry's Commentary on the Whole Bible"],
  [/^pg-spurgeon-treasury-/, 'The Treasury of David'],
  [/^pg-muller-narrative-/, "A Narrative of the Lord's Dealings with George Müller"],
  [/^pg-clement-alex-/, 'The Writings of Clement of Alexandria'],
  [/^pg-origen-/, 'The Writings of Origen'],
  [/^pg-hippolytus-/, 'The Refutation of All Heresies'],
  [/^pg-augustine-city-/, 'The City of God'],
  [/^pg-josephus-/, 'The Works of Josephus'],
  [/^ia-gwatkin-early-church-/, 'Early Church History to A.D. 313'],
  [/^schaff-hcc/, 'History of the Christian Church'],
  [/^schaff-creeds/, 'The Creeds of Christendom'],
  [/^pg-luther-works-/, 'Works of Martin Luther'],
  [/^pg-luther-genesis-/, 'Luther’s Commentary on Genesis'],
  [/^pg-calvin-institutes-/, 'Institutes of the Christian Religion'],
  [/^pg-whitefield-sermons-/, 'The Sermons of George Whitefield'],
  [/^pg-daubigne-reformation-/, 'History of the Reformation of the Sixteenth Century'],
  [/^pg-lindsay-reformation-/, 'A History of the Reformation'],
];

/** Gives every entry its shelf, its author, and a series where it is one of several volumes. */
export function arrangeShelves(entries: CatalogueEntry[]) {
  for (const e of entries) {
    e.shelf = shelfOf(e);
    // Most titles are "Author: Title"; the Fathers volumes' are "Era: Writers".
    const named = /^([^:]{2,60}): /.exec(e.edition.title);
    if (named && e.work.kind !== 'scripture' && !/^(anf|npnf)/.test(e.key)) e.author = named[1];
    if (!e.edition.series) {
      const hit = SERIES.find(([re]) => re.test(e.key));
      if (hit) {
        e.edition.series = hit[1];
        e.edition.volume ??= /(\d+)$/.exec(e.key)?.[1];
      }
    }
  }
}
