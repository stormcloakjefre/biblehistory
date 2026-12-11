/**
 * The texts this library imports, with the rights record for each one.
 * Every entry says why we may use the text (rights_basis) and the exact
 * credit to print; the importer also stores a snapshot of the source's own
 * terms at download time. Nothing here is guessed: descriptions follow what
 * the source itself says (e.g. eBible calls `hbo` "the Masoretic Text"
 * without naming the edition, so we do not call it WLC).
 */
import { arrangeShelves } from './shelves.ts';

export interface CatalogueEntry {
  key: string;
  format: 'usfm-zip' | 'thml' | 'gutenberg-html' | 'archive-pdf';
  /** For a scanned book (archive-pdf): where its text is and how chapters are marked. */
  pdf?: { textFrom: number; textTo: number; chapter?: string; titles?: string[] };
  sourceUrl: string;
  /** The source's own cover picture, if it has one (shown on the library shelf). */
  coverUrl?: string;
  /** A file inside the zip that holds the terms, or a separate page to snapshot. */
  terms: { inZip: string } | { url: string };
  work: {
    title: string;
    shortTitle?: string;
    kind: 'scripture' | 'patristic' | 'commentary' | 'theology';
    originalLanguage: string;
    refScheme?: string;
    dateDisplay?: string;
  };
  edition: {
    title: string;
    abbreviation: string;
    language: string;
    ftsConfig: 'english' | 'spanish' | 'simple';
    versification?: 'KJV' | 'MT' | 'LXX';
    editionStatement?: string;
    publisher?: string;
    publicationYear?: number;
    series?: string;
    volume?: string;
  };
  rights: {
    status: 'public_domain' | 'open_license' | 'licensed';
    licenseName?: string;
    licenseUrl?: string;
    basis: string;
    attribution?: string;
    note?: string;
    textLocked?: boolean;
    shareAlike?: boolean;
  };
  /** Kept in the owner's private library, not shared with other accounts. */
  ownerPrivate?: boolean;
  /** The library shelf it stands on (set by arrangeShelves in shelves.ts). */
  shelf?: string;
  /** Who wrote it, for the library (set by arrangeShelves from the title). */
  author?: string;
}

const ROMAN =
  'I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX XXI XXII XXIII XXIV XXV XXVI'.split(
    ' ',
  );
const ebible = (id: string) => `https://ebible.org/Scriptures/${id}_usfm.zip`;
const scripture = (title: string, lang: string) => ({
  title,
  kind: 'scripture' as const,
  originalLanguage: lang,
  refScheme: 'osis',
});

const CCEL_RIGHTS = {
  status: 'licensed' as const,
  licenseName: 'CCEL terms of use',
  licenseUrl: 'https://www.ccel.org/about/copyright.html',
  basis:
    'CCEL terms: "may be used for personal, educational, or non-profit purposes"; kept private to the owner, not republished',
  attribution: 'Electronic text from the Christian Classics Ethereal Library (ccel.org).',
};

export const CATALOGUE: CatalogueEntry[] = [
  {
    key: 'eng-kjv',
    format: 'usfm-zip',
    sourceUrl: ebible('eng-kjv2006'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The Holy Bible', 'hbo'),
    edition: {
      title: 'King James Version (1769 text)',
      abbreviation: 'KJV',
      language: 'en',
      ftsConfig: 'english',
      versification: 'KJV',
      publicationYear: 1769,
      editionStatement: 'Standardised text of 1769, protocanon only, as published by eBible.org',
    },
    rights: {
      status: 'public_domain',
      basis:
        'Public domain outside the UK (published 1611/1769); eBible.org marks it Public Domain',
      note: 'In the United Kingdom the KJV remains under Crown letters patent; the public-domain status applies elsewhere.',
    },
  },
  {
    key: 'eng-web',
    format: 'usfm-zip',
    sourceUrl: ebible('engwebp'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The Holy Bible', 'hbo'),
    edition: {
      title: 'World English Bible',
      abbreviation: 'WEB',
      language: 'en',
      ftsConfig: 'english',
      versification: 'KJV',
      publisher: 'eBible.org',
    },
    rights: {
      status: 'public_domain',
      basis: 'Dedicated to the public domain by eBible.org',
      attribution:
        'World English Bible (public domain). "World English Bible" is a trademark of eBible.org.',
      note: 'The name is a trademark: the text must not be altered while it carries the name, so it is locked.',
      textLocked: true,
    },
  },
  {
    key: 'eng-bsb',
    format: 'usfm-zip',
    sourceUrl: ebible('engbsb'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The Holy Bible', 'hbo'),
    edition: {
      title: 'Berean Standard Bible',
      abbreviation: 'BSB',
      language: 'en',
      ftsConfig: 'english',
      versification: 'KJV',
      publisher: 'BSB Publishing',
    },
    rights: {
      status: 'public_domain',
      basis: 'Dedicated to the public domain by BSB Publishing (2023)',
      attribution: 'The Holy Bible, Berean Standard Bible, BSB (public domain).',
    },
  },
  {
    key: 'eng-brenton',
    format: 'usfm-zip',
    sourceUrl: ebible('eng-Brenton'),
    terms: { inZip: 'copr.htm' },
    work: {
      title: 'The Septuagint',
      shortTitle: 'LXX',
      kind: 'scripture',
      originalLanguage: 'grc',
      refScheme: 'osis',
    },
    edition: {
      title: 'Brenton Septuagint Translation',
      abbreviation: 'Brenton',
      language: 'en',
      ftsConfig: 'english',
      versification: 'LXX',
      publicationYear: 1851,
    },
    rights: {
      status: 'public_domain',
      basis: 'Published 1851; public domain',
      note: 'Chapter and verse numbers follow the Septuagint, not the English Bible.',
    },
  },
  {
    key: 'grc-rp2018',
    format: 'usfm-zip',
    sourceUrl: ebible('grcmt'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The New Testament', 'grc'),
    edition: {
      title: 'The New Testament in the Original Greek: Byzantine Textform (Robinson-Pierpont 2018)',
      abbreviation: 'RP2018',
      language: 'grc',
      ftsConfig: 'simple',
      versification: 'KJV',
      publicationYear: 2018,
      editionStatement: 'Unaccented text as distributed by eBible.org',
    },
    rights: {
      status: 'public_domain',
      basis: 'Released into the public domain by Maurice A. Robinson and William G. Pierpont',
      attribution: 'Robinson-Pierpont Byzantine Textform 2018 (public domain).',
    },
  },
  {
    key: 'grc-sblgnt',
    format: 'usfm-zip',
    sourceUrl: ebible('grcsbl'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The New Testament', 'grc'),
    edition: {
      title: 'The Greek New Testament: SBL Edition',
      abbreviation: 'SBLGNT',
      language: 'grc',
      ftsConfig: 'simple',
      versification: 'KJV',
      publicationYear: 2010,
      publisher: 'Society of Biblical Literature and Logos Bible Software',
      editionStatement:
        'Source dated 2023-07-10, converted to USFM by eBible.org; this library also re-encodes it (markup spans)',
    },
    rights: {
      status: 'open_license',
      licenseName: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      basis: 'Creative Commons Attribution 4.0',
      attribution:
        'SBL Greek New Testament. Copyright © 2010 Society of Biblical Literature and Logos Bible Software. Licensed under CC BY 4.0; converted for this library (no endorsement implied).',
    },
  },
  {
    key: 'hbo-mt',
    format: 'usfm-zip',
    sourceUrl: ebible('hbo'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The Hebrew Bible', 'hbo'),
    edition: {
      title: 'The Old Testament in Ancient Hebrew, following the Masoretic Text',
      abbreviation: 'MT',
      language: 'hbo',
      ftsConfig: 'simple',
      versification: 'MT',
    },
    rights: {
      status: 'public_domain',
      basis: 'eBible.org marks it Public Domain',
      note: 'eBible does not name the underlying edition; it is not labelled WLC here for that reason.',
    },
  },
  {
    key: 'npnf1-07',
    format: 'thml',
    sourceUrl: 'https://ccel.org/ccel/s/schaff/npnf107.xml',
    terms: { url: 'https://www.ccel.org/about/copyright.html' },
    work: {
      title: 'Homilies on the Gospel of John; Homilies on the First Epistle of John; Soliloquies',
      kind: 'patristic',
      originalLanguage: 'la',
    },
    edition: {
      title: 'St. Augustin: Homilies on the Gospel of John, First Epistle of John, Soliloquies',
      abbreviation: 'NPNF1 7',
      language: 'en',
      ftsConfig: 'english',
      series: 'Nicene and Post-Nicene Fathers, Series 1',
      volume: '7',
    },
    rights: CCEL_RIGHTS,
    ownerPrivate: true,
  },
  {
    key: 'npnf1-14',
    format: 'thml',
    sourceUrl: 'https://ccel.org/ccel/s/schaff/npnf114.xml',
    terms: { url: 'https://www.ccel.org/about/copyright.html' },
    work: {
      title: 'Homilies on the Gospel of St. John and the Epistle to the Hebrews',
      kind: 'patristic',
      originalLanguage: 'grc',
    },
    edition: {
      title: 'St. Chrysostom: Homilies on the Gospel of St. John and the Epistle to the Hebrews',
      abbreviation: 'NPNF1 14',
      language: 'en',
      ftsConfig: 'english',
      series: 'Nicene and Post-Nicene Fathers, Series 1',
      volume: '14',
    },
    rights: CCEL_RIGHTS,
    ownerPrivate: true,
  },
  {
    key: 'npnf2-07',
    format: 'thml',
    sourceUrl: 'https://ccel.org/ccel/s/schaff/npnf207.xml',
    terms: { url: 'https://www.ccel.org/about/copyright.html' },
    work: {
      title: 'Catechetical Lectures; Orations and Letters',
      kind: 'patristic',
      originalLanguage: 'grc',
    },
    edition: {
      title: 'Cyril of Jerusalem, Gregory Nazianzen: Catechetical Lectures, Orations and Letters',
      abbreviation: 'NPNF2 7',
      language: 'en',
      ftsConfig: 'english',
      series: 'Nicene and Post-Nicene Fathers, Series 2',
      volume: '7',
    },
    rights: CCEL_RIGHTS,
    ownerPrivate: true,
  },
];

/**
 * Wave two: Protestant, evangelical and devotional classics from CCEL. Every
 * one was first published before 1931 by an author long dead, and CCEL marks
 * the text public domain where it says anything. They are still taken from
 * CCEL's site under its terms, so, like the NPNF volumes, they stay private
 * to the owner. (Sharing them with other accounts would mean taking the text
 * from a source without such terms, such as Project Gutenberg.)
 */
const ccel = (
  author: string,
  slug: string,
  w: { title: string; kind: 'commentary' | 'theology'; date: string; author: string; abbr: string },
): CatalogueEntry => ({
  key: `${author}-${slug}`.replace(/_/g, '-'),
  format: 'thml',
  sourceUrl: `https://ccel.org/ccel/${author[0]}/${author}/${slug}.xml`,
  terms: { url: 'https://www.ccel.org/about/copyright.html' },
  work: { title: w.title, kind: w.kind, originalLanguage: 'en', dateDisplay: w.date },
  edition: {
    title: `${w.author}: ${w.title}`,
    abbreviation: w.abbr,
    language: 'en',
    ftsConfig: 'english',
  },
  rights: {
    ...CCEL_RIGHTS,
    note: `Underlying text in the public domain (first published ${w.date}).`,
  },
  ownerPrivate: true,
});

const henryVolumes = [
  ['mhc1', 'I (Genesis to Deuteronomy)'],
  ['mhc2', 'II (Joshua to Esther)'],
  ['mhc3', 'III (Job to Song of Solomon)'],
  ['mhc4', 'IV (Isaiah to Malachi)'],
  ['mhc5', 'V (Matthew to John)'],
  ['mhc6', 'VI (Acts to Revelation)'],
] as const;

export const WAVE_TWO: CatalogueEntry[] = [
  ...henryVolumes.map(([slug, vol], i) =>
    ccel('henry', slug, {
      title: `Commentary on the Whole Bible, Volume ${vol}`,
      kind: 'commentary',
      date: '1706–1721',
      author: 'Matthew Henry',
      abbr: `MHC ${i + 1}`,
    }),
  ),
  ccel('wesley', 'notes', {
    title: 'Explanatory Notes upon the Old and New Testaments',
    kind: 'commentary',
    date: '1755–1766',
    author: 'John Wesley',
    abbr: 'Wesley Notes',
  }),
  ccel('wesley', 'sermons', {
    title: 'Sermons on Several Occasions',
    kind: 'theology',
    date: '1746–1760',
    author: 'John Wesley',
    abbr: 'Wesley Sermons',
  }),
  ccel('spurgeon', 'morneve', {
    title: 'Morning and Evening',
    kind: 'theology',
    date: '1865–1869',
    author: 'C. H. Spurgeon',
    abbr: 'Morning and Evening',
  }),
  ccel('spurgeon', 'grace', {
    title: 'All of Grace',
    kind: 'theology',
    date: '1886',
    author: 'C. H. Spurgeon',
    abbr: 'All of Grace',
  }),
  ccel('bunyan', 'pilgrim', {
    title: "The Pilgrim's Progress",
    kind: 'theology',
    date: '1678–1684',
    author: 'John Bunyan',
    abbr: "Pilgrim's Progress",
  }),
  ccel('bunyan', 'grace', {
    title: 'Grace Abounding to the Chief of Sinners',
    kind: 'theology',
    date: '1666',
    author: 'John Bunyan',
    abbr: 'Grace Abounding',
  }),
  ccel('edwards', 'affections', {
    title: 'A Treatise Concerning Religious Affections',
    kind: 'theology',
    date: '1746',
    author: 'Jonathan Edwards',
    abbr: 'Religious Affections',
  }),
  ccel('owen', 'mort', {
    title: 'Of the Mortification of Sin in Believers',
    kind: 'theology',
    date: '1656',
    author: 'John Owen',
    abbr: 'Mortification',
  }),
  ccel('owen', 'pneum', {
    title: 'Pneumatologia: A Discourse Concerning the Holy Spirit',
    kind: 'theology',
    date: '1674',
    author: 'John Owen',
    abbr: 'Pneumatologia',
  }),
  ccel('ryle', 'holiness', {
    title: 'Holiness: Its Nature, Hindrances, Difficulties, and Roots',
    kind: 'theology',
    date: '1877–1879',
    author: 'J. C. Ryle',
    abbr: 'Holiness',
  }),
  ccel('ryle', 'matthew', {
    title: 'Expository Thoughts on Matthew',
    kind: 'commentary',
    date: '1856',
    author: 'J. C. Ryle',
    abbr: 'Ryle Matthew',
  }),
  ccel('torrey', 'pray', {
    title: 'How to Pray',
    kind: 'theology',
    date: '1900',
    author: 'R. A. Torrey',
    abbr: 'How to Pray',
  }),
  ccel('torrey', 'work_holy_spirit', {
    title: 'The Person and Work of the Holy Spirit',
    kind: 'theology',
    date: '1910',
    author: 'R. A. Torrey',
    abbr: 'Torrey Holy Spirit',
  }),
  ccel('murray', 'prayer', {
    title: 'With Christ in the School of Prayer',
    kind: 'theology',
    date: '1885',
    author: 'Andrew Murray',
    abbr: 'School of Prayer',
  }),
  ccel('murray', 'surrender', {
    title: 'Absolute Surrender',
    kind: 'theology',
    date: '1895',
    author: 'Andrew Murray',
    abbr: 'Absolute Surrender',
  }),
  ccel('murray', 'true_vine', {
    title: 'The True Vine',
    kind: 'theology',
    date: '1898',
    author: 'Andrew Murray',
    abbr: 'True Vine',
  }),
  ccel('murray', 'waiting', {
    title: 'Waiting on God',
    kind: 'theology',
    date: '1896',
    author: 'Andrew Murray',
    abbr: 'Waiting on God',
  }),
  ccel('meyer', 'guidance', {
    title: 'The Secret of Guidance',
    kind: 'theology',
    date: '1896',
    author: 'F. B. Meyer',
    abbr: 'Secret of Guidance',
  }),
];
CATALOGUE.push(...WAVE_TWO);

/**
 * Project Gutenberg books, shared with every account. The rule for this
 * wave: first published before 1931 (public domain in the US) and every
 * credited author and editor died before 1956 (public domain in
 * life-plus-70 countries too). Books whose editor's dates are unknown are
 * left out. The Project Gutenberg trademark licence travels with each
 * edition as its terms snapshot.
 */
const PG_LICENCE = 'https://www.gutenberg.org/policy/license.html';
const pg = (
  id: number,
  key: string,
  w: {
    title: string;
    kind: 'commentary' | 'theology' | 'patristic';
    date: string;
    author: string;
    died: number;
    abbr: string;
    editor?: string;
    lang?: string;
  },
): CatalogueEntry => ({
  key: `pg-${key}`,
  format: 'gutenberg-html',
  sourceUrl: `https://www.gutenberg.org/cache/epub/${id}/pg${id}-images.html`,
  terms: { url: PG_LICENCE },
  work: {
    title: w.title,
    kind: w.kind,
    originalLanguage: w.lang ?? 'en',
    dateDisplay: w.date,
  },
  edition: {
    title: `${w.author}: ${w.title}`,
    abbreviation: w.abbr,
    language: 'en',
    ftsConfig: 'english',
    publisher: 'Project Gutenberg',
    editionStatement: `Project Gutenberg eBook #${id}`,
  },
  rights: {
    status: 'public_domain',
    licenseName: 'Public domain (Project Gutenberg)',
    licenseUrl: PG_LICENCE,
    basis: `First published ${w.date}; ${w.author} died ${w.died}${w.editor ? `; ${w.editor}` : ''}. Public domain in the US and in life-plus-70 countries.`,
    attribution: `Text from Project Gutenberg eBook #${id} (www.gutenberg.org/ebooks/${id}).`,
  },
});

const BUNYAN = { author: 'John Bunyan', died: 1688, kind: 'theology' as const };
const EDWARDS = { author: 'Jonathan Edwards', died: 1758, kind: 'theology' as const };
const MOODY = { author: 'D. L. Moody', died: 1899, kind: 'theology' as const };
const MULLER = { author: 'George Müller', died: 1898, kind: 'theology' as const };
const TAYLOR = { author: 'J. Hudson Taylor', died: 1905, kind: 'theology' as const };
const MURRAY = { author: 'Andrew Murray', died: 1917, kind: 'theology' as const };
const MEYER = { author: 'F. B. Meyer', died: 1929, kind: 'commentary' as const };
const TORREY = { author: 'R. A. Torrey', died: 1928, kind: 'theology' as const };
const RYLE = { author: 'J. C. Ryle', died: 1900, kind: 'theology' as const };
const SPURGEON = { author: 'C. H. Spurgeon', died: 1892, kind: 'theology' as const };

export const WAVE_THREE: CatalogueEntry[] = [
  pg(131, 'bunyan-pilgrim', {
    ...BUNYAN,
    title: "The Pilgrim's Progress",
    date: '1678',
    abbr: "Pilgrim's Progress",
  }),
  pg(654, 'bunyan-grace', {
    ...BUNYAN,
    title: 'Grace Abounding to the Chief of Sinners',
    date: '1666',
    abbr: 'Grace Abounding',
    editor: 'illustrator Harold Copping died 1932',
  }),
  pg(395, 'bunyan-holy-war', { ...BUNYAN, title: 'The Holy War', date: '1682', abbr: 'Holy War' }),
  pg(1986, 'bunyan-badman', {
    ...BUNYAN,
    title: 'The Life and Death of Mr. Badman',
    date: '1680',
    abbr: 'Mr. Badman',
  }),
  pg(3270, 'bunyan-jerusalem-sinner', {
    ...BUNYAN,
    title: 'The Jerusalem Sinner Saved',
    date: '1688',
    abbr: 'Jerusalem Sinner',
  }),
  pg(13750, 'bunyan-heavenly-footman', {
    ...BUNYAN,
    title: 'The Heavenly Footman',
    date: '1698',
    abbr: 'Heavenly Footman',
  }),
  pg(34632, 'edwards-sermons', {
    ...EDWARDS,
    title: 'Selected Sermons',
    date: '1904 (sermons 1731–1758)',
    abbr: 'Edwards Sermons',
    editor: 'editor H. N. Gardiner died 1927',
  }),
  pg(65066, 'edwards-brainerd', {
    ...EDWARDS,
    title: 'The Life of David Brainerd',
    date: '1749',
    abbr: 'Life of Brainerd',
    editor: 'diarist David Brainerd died 1747',
  }),
  pg(30449, 'moody-way-to-god', {
    ...MOODY,
    title: 'The Way to God and How to Find It',
    date: '1884',
    abbr: 'Way to God',
  }),
  pg(33341, 'moody-secret-power', {
    ...MOODY,
    title: 'Secret Power',
    date: '1881',
    abbr: 'Secret Power',
  }),
  pg(30657, 'moody-sovereign-grace', {
    ...MOODY,
    title: 'Sovereign Grace',
    date: '1891',
    abbr: 'Sovereign Grace',
  }),
  pg(33015, 'moody-overcoming-life', {
    ...MOODY,
    title: 'The Overcoming Life, and Other Sermons',
    date: '1896',
    abbr: 'Overcoming Life',
  }),
  pg(33340, 'moody-weighed', {
    ...MOODY,
    title: 'Weighed and Wanting: Addresses on the Ten Commandments',
    date: '1898',
    abbr: 'Weighed and Wanting',
  }),
  pg(36655, 'moody-bible-study', {
    ...MOODY,
    title: 'Pleasure & Profit in Bible Study',
    date: '1895',
    abbr: 'Pleasure & Profit',
  }),
  pg(61883, 'moody-prevailing-prayer', {
    ...MOODY,
    title: 'Prevailing Prayer: What Hinders It?',
    date: '1884',
    abbr: 'Prevailing Prayer',
  }),
  pg(30740, 'moody-men-of-bible', {
    ...MOODY,
    title: 'Men of the Bible',
    date: '1898',
    abbr: 'Men of the Bible',
  }),
  pg(20379, 'muller-narrative-1', {
    ...MULLER,
    title: "A Narrative of Some of the Lord's Dealings with George Müller, Part 1",
    date: '1837',
    abbr: 'Müller Narrative 1',
  }),
  pg(22034, 'muller-narrative-2', {
    ...MULLER,
    title: "A Narrative of Some of the Lord's Dealings with George Müller, Part 2",
    date: '1841',
    abbr: 'Müller Narrative 2',
  }),
  pg(22148, 'muller-narrative-3', {
    ...MULLER,
    title: "A Narrative of Some of the Lord's Dealings with George Müller, Part 3",
    date: '1845–1856',
    abbr: 'Müller Narrative 3',
  }),
  pg(20245, 'muller-narrative-4', {
    ...MULLER,
    title: "A Narrative of Some of the Lord's Dealings with George Müller, Part 4",
    date: '1856–1874',
    abbr: 'Müller Narrative 4',
  }),
  pg(26744, 'taylor-retrospect', {
    ...TAYLOR,
    title: 'A Retrospect',
    date: '1894',
    abbr: 'Retrospect',
  }),
  pg(23438, 'taylor-ribband', {
    ...TAYLOR,
    title: 'A Ribband of Blue, and Other Bible Studies',
    date: '1897',
    abbr: 'Ribband of Blue',
  }),
  pg(26172, 'taylor-union', {
    ...TAYLOR,
    title: 'Union and Communion: Thoughts on the Song of Solomon',
    date: '1893',
    abbr: 'Union and Communion',
  }),
  pg(26384, 'taylor-separation', {
    ...TAYLOR,
    title: 'Separation and Service: Thoughts on Numbers VI, VII',
    date: '1898',
    abbr: 'Separation and Service',
  }),
  pg(57109, 'taylor-springs', {
    ...TAYLOR,
    title: 'Unfailing Springs',
    date: '1902',
    abbr: 'Unfailing Springs',
  }),
  pg(57121, 'murray-humility', {
    ...MURRAY,
    title: 'Humility: The Beauty of Holiness',
    date: '1895',
    abbr: 'Humility',
  }),
  pg(26709, 'murray-teach-pray', {
    ...MURRAY,
    title: 'Lord, Teach Us To Pray',
    date: '1896',
    abbr: 'Teach Us To Pray',
  }),
  pg(29296, 'murray-intercession', {
    ...MURRAY,
    title: 'The Ministry of Intercession',
    date: '1897',
    abbr: 'Ministry of Intercession',
  }),
  pg(26990, 'murray-holy', {
    ...MURRAY,
    title: 'Holy in Christ',
    date: '1887',
    abbr: 'Holy in Christ',
  }),
  pg(12854, 'murray-indwelling', {
    ...MURRAY,
    title: "The Master's Indwelling",
    date: '1896',
    abbr: "Master's Indwelling",
  }),
  pg(26003, 'murray-jesus-himself', {
    ...MURRAY,
    title: 'Jesus Himself',
    date: '1893',
    abbr: 'Jesus Himself',
  }),
  pg(41994, 'murray-money', {
    ...MURRAY,
    title: "Money: Thoughts for God's Stewards",
    date: '1897',
    abbr: 'Money',
  }),
  pg(22376, 'meyer-uttermost', {
    ...MEYER,
    title: 'Love to the Uttermost: Expositions of John XIII–XXI',
    date: '1899',
    abbr: 'Love to the Uttermost',
  }),
  pg(25904, 'meyer-baptist', {
    ...MEYER,
    title: 'John the Baptist',
    date: '1900',
    abbr: 'John the Baptist',
  }),
  pg(28416, 'simpson-days', {
    author: 'A. B. Simpson',
    died: 1919,
    kind: 'theology',
    title: 'Days of Heaven upon Earth',
    date: '1897',
    abbr: 'Days of Heaven',
  }),
  pg(30241, 'torrey-holy-spirit', {
    ...TORREY,
    title: 'The Person and Work of the Holy Spirit',
    date: '1910',
    abbr: 'Person & Work of the Spirit',
  }),
  pg(51931, 'torrey-bring-men', {
    ...TORREY,
    title: 'How to Bring Men to Christ',
    date: '1893',
    abbr: 'Bring Men to Christ',
  }),
  pg(52648, 'torrey-fundamentals', {
    ...TORREY,
    title: 'The Fundamental Doctrines of the Christian Faith',
    date: '1918',
    abbr: 'Fundamental Doctrines',
  }),
  pg(55743, 'torrey-succeed', {
    ...TORREY,
    title: 'How to Succeed in the Christian Life',
    date: '1906',
    abbr: 'Succeed in Christian Life',
  }),
  pg(38162, 'ryle-practical', {
    ...RYLE,
    title: 'Practical Religion',
    date: '1878',
    abbr: 'Practical Religion',
  }),
  pg(62001, 'ryle-cross', {
    ...RYLE,
    title: 'The Cross: A Tract for the Times',
    date: '1852',
    abbr: 'The Cross',
  }),
  pg(34727, 'ryle-whitefield', {
    ...RYLE,
    title: 'A Sketch of the Life and Labors of George Whitefield',
    date: '1868',
    abbr: 'Whitefield',
  }),
  pg(60669, 'spurgeon-wicket-gate', {
    ...SPURGEON,
    title: 'Around the Wicket Gate',
    date: '1890',
    abbr: 'Wicket Gate',
  }),
  pg(42558, 'spurgeon-illustration', {
    ...SPURGEON,
    title: 'The Art of Illustration',
    date: '1894',
    abbr: 'Art of Illustration',
  }),
  pg(79723, 'spurgeon-treasury-1', {
    ...SPURGEON,
    kind: 'commentary',
    title: 'The Treasury of David, Volume 1 (Psalms 1–26)',
    date: '1869',
    abbr: 'Treasury 1',
  }),
  pg(79727, 'spurgeon-treasury-2', {
    ...SPURGEON,
    kind: 'commentary',
    title: 'The Treasury of David, Volume 2 (Psalms 27–57)',
    date: '1870',
    abbr: 'Treasury 2',
  }),
];
CATALOGUE.push(...WAVE_THREE);

/**
 * Wave four: early Pentecostal and healing books, scanned by the Internet
 * Archive from library copies. Same rule as wave three: first published
 * before 1931, and the author died before 1956. The scan's text layer is
 * read like an uploaded PDF; chapter titles are checked by hand against the
 * page images. The Archive's page for the item is kept as the terms snapshot.
 */
const archive = (
  id: string,
  key: string,
  w: { title: string; date: string; author: string; died: number; abbr: string; edition: string },
  pdf: NonNullable<CatalogueEntry['pdf']>,
  /** The scan's file name, when the Archive did not name it after the item. */
  file = `${id}.pdf`,
): CatalogueEntry => ({
  key: `ia-${key}`,
  format: 'archive-pdf',
  sourceUrl: `https://archive.org/download/${id}/${encodeURIComponent(file)}`,
  // The Archive's picture of the item: the scan's first page, its cover.
  coverUrl: `https://archive.org/services/img/${id}`,
  terms: { url: `https://archive.org/details/${id}` },
  pdf,
  work: { title: w.title, kind: 'theology', originalLanguage: 'en', dateDisplay: w.date },
  edition: {
    title: `${w.author}: ${w.title}`,
    abbreviation: w.abbr,
    language: 'en',
    ftsConfig: 'english',
    publisher: 'Internet Archive',
    editionStatement: `${w.edition}; scan archive.org/details/${id}`,
  },
  rights: {
    status: 'public_domain',
    licenseName: 'Public domain',
    basis: `First published ${w.date}; ${w.author} died ${w.died}. Public domain in the US and in life-plus-70 countries.`,
    attribution: `Scanned by the Internet Archive (archive.org/details/${id}).`,
    note: 'Text from the scan’s text recognition: expect occasional misread words.',
  },
});

const WAVE_FOUR: CatalogueEntry[] = [
  archive(
    'everincreasingfa00wigg_0',
    'wigglesworth-faith',
    {
      title: 'Ever-Increasing Faith',
      date: '1924',
      author: 'Smith Wigglesworth',
      died: 1947,
      abbr: 'Ever-Increasing Faith',
      edition: 'First edition, South Pasadena, 1924 (Library of Congress copy)',
    },
    {
      textFrom: 10,
      textTo: 162,
      chapter: '^CHAPTER\\b',
      titles: [
        'Have Faith in God',
        'Deliverance to the Captives',
        'The Power of the Name',
        'Wilt Thou Be Made Whole?',
        'I Am the Lord That Healeth Thee',
        'Himself Took Our Infirmities',
        'Our Risen Christ',
        'Righteousness',
        '“The Words of This Life”',
        'Life in the Spirit',
        'What It Means to Be Full of the Spirit',
        'The Bible Evidence of the Baptism of the Holy Ghost',
        'Concerning Spiritual Gifts',
        'The Word of Knowledge, and Faith',
        'Gifts of Healings, and Miracles',
        'The Gift of Prophecy',
        'The Discerning of Spirits',
        'The Gift of Tongues',
      ].map((t, i) => `${ROMAN[i]}. ${t}`),
    },
  ),
  archive(
    'gospelofhealing0000absi',
    'simpson-healing',
    {
      title: 'The Gospel of Healing',
      date: '1885 (revised edition 1915)',
      author: 'A. B. Simpson',
      died: 1919,
      abbr: 'Gospel of Healing',
      edition: 'Revised edition, copyright 1915 (Christian Publications reprint)',
    },
    {
      textFrom: 6,
      textTo: 193,
      chapter: '^[CG]HAPTER',
      titles: [
        'The Scriptural Foundation',
        'Principles of Divine Healing',
        'Popular Objections',
        'Practical Directions',
        'Scripture Testimonies',
        'Personal Testimony',
        'Testimony of the Work',
      ].map((t, i) => `${ROMAN[i]}. ${t}`),
    },
  ),
  archive(
    'thisisthatperson00mcphrich',
    'mcpherson-this-is-that',
    {
      title: 'This Is That: Personal Experiences, Sermons and Writings',
      date: '1919',
      author: 'Aimee Semple McPherson',
      died: 1944,
      abbr: 'This Is That',
      edition: 'Bridal Call Publishing House, Los Angeles, c1921 (University of California copy)',
    },
    {
      textFrom: 18,
      textTo: 728,
      chapter: '^(CHAPT[EO]?[RE]?\\b|Part ?[I1l]{1,3}V?\\b|Parti\\b)',
      titles: [
        'Part I. Personal Testimony',
        ...[
          'My Mother',
          'The Baby',
          'Childhood Days',
          'Girlhood',
          'Salvation and the Baptism of the Holy Spirit',
          'Calling into the Vineyard, and Marriage',
          'Early Ministry: My Broken Ankle Healed',
          'Call to Foreign Fields',
          'The Death of My Husband',
          'Nineveh to Tarshish, and Return',
          'Getting Back',
          'Revival Fires Fall',
          'Called to Dwell in Tents',
          'The Bridal Call',
          'Call to Long Branch, N. J.',
          'Second Southern Campaign and Gospel Auto Work',
          'Meetings in Virginia and Gospel Auto News',
          'Nation Wide Camp, Philadelphia',
          'Meetings from Mass. to New York',
          'The Trans-Continental Gospel Tour',
          'Mighty Downpour at Los Angeles',
          '“The House That God Built”',
          'Los Angeles to San Francisco',
        ].map((t, i) => `${ROMAN[i]}. ${t}`),
        'Part II. Testimony of Those Touched by God in Our Meetings',
        'Part III. Some Sermons and Writings',
        'Part IV. Visions, Prophecies, Messages',
      ],
    },
  ),
];
CATALOGUE.push(...WAVE_FOUR);

/**
 * Wave five: the rest of Schaff's Ante-Nicene, Nicene and Post-Nicene Fathers
 * from CCEL (the three volumes above stay where they are). ANF 1 holds the
 * Apostolic Fathers; ANF 7 holds the Didache ("The Teaching of the Twelve
 * Apostles"); NPNF² 1 is Eusebius's Church History. ANF 10 is only a
 * bibliography and index, so it is left out. CCEL's terms apply, so like the
 * others they are private to the owner.
 */
const fathers = (
  series: 'anf' | 'npnf1' | 'npnf2',
  vol: number,
  title: string,
  originalLanguage: 'grc' | 'la',
): CatalogueEntry => {
  const n = String(vol).padStart(2, '0');
  const names = {
    anf: ['Ante-Nicene Fathers', 'ANF', 'ANF'],
    npnf1: ['Nicene and Post-Nicene Fathers, Series 1', 'NPNF¹', 'NPNF1'],
    npnf2: ['Nicene and Post-Nicene Fathers, Series 2', 'NPNF²', 'NPNF2'],
  }[series];
  return {
    key: `${series}-${n}`,
    format: 'thml',
    sourceUrl: `https://ccel.org/ccel/s/schaff/${series}${n}.xml`,
    terms: { url: 'https://www.ccel.org/about/copyright.html' },
    work: { title, kind: 'patristic', originalLanguage },
    edition: {
      title,
      abbreviation: `${names[2]} ${vol}`,
      language: 'en',
      ftsConfig: 'english',
      series: names[0],
      volume: String(vol),
    },
    rights: CCEL_RIGHTS,
    ownerPrivate: true,
  };
};

const WAVE_FIVE: CatalogueEntry[] = [
  fathers('anf', 1, 'The Apostolic Fathers with Justin Martyr and Irenaeus', 'grc'),
  fathers(
    'anf',
    2,
    'Fathers of the Second Century: Hermas, Tatian, Athenagoras, Theophilus, Clement of Alexandria',
    'grc',
  ),
  fathers('anf', 3, 'Latin Christianity: Tertullian (Parts I–III)', 'la'),
  fathers(
    'anf',
    4,
    'Fathers of the Third Century: Tertullian (Part IV), Minucius Felix, Commodian, Origen',
    'la',
  ),
  fathers('anf', 5, 'Fathers of the Third Century: Hippolytus, Cyprian, Caius, Novatian', 'la'),
  fathers(
    'anf',
    6,
    'Fathers of the Third Century: Gregory Thaumaturgus, Dionysius the Great, Julius Africanus, Methodius, Arnobius',
    'grc',
  ),
  fathers(
    'anf',
    7,
    'Fathers of the Third and Fourth Centuries: Lactantius, Victorinus, the Didache, Apostolic Constitutions, Liturgies',
    'grc',
  ),
  fathers(
    'anf',
    8,
    'Fathers of the Third and Fourth Centuries: Twelve Patriarchs, Clementina, Apocrypha, Syriac Documents',
    'grc',
  ),
  fathers(
    'anf',
    9,
    'Recently Discovered Additions to Early Christian Literature; Commentaries of Origen',
    'grc',
  ),
  fathers('npnf1', 1, 'St. Augustin: Confessions and Letters', 'la'),
  fathers('npnf1', 2, 'St. Augustin: City of God, Christian Doctrine', 'la'),
  fathers('npnf1', 3, 'St. Augustin: On the Holy Trinity, Doctrinal and Moral Treatises', 'la'),
  fathers('npnf1', 4, 'St. Augustin: Against the Manichaeans and the Donatists', 'la'),
  fathers('npnf1', 5, 'St. Augustin: Anti-Pelagian Writings', 'la'),
  fathers(
    'npnf1',
    6,
    'St. Augustin: Sermon on the Mount, Harmony of the Gospels, Homilies on the Gospels',
    'la',
  ),
  fathers('npnf1', 8, 'St. Augustin: Expositions on the Psalms', 'la'),
  fathers(
    'npnf1',
    9,
    'St. Chrysostom: On the Priesthood, Ascetic Treatises, Homilies on the Statues',
    'grc',
  ),
  fathers('npnf1', 10, 'St. Chrysostom: Homilies on the Gospel of Saint Matthew', 'grc'),
  fathers('npnf1', 11, 'St. Chrysostom: Homilies on Acts and Romans', 'grc'),
  fathers('npnf1', 12, 'St. Chrysostom: Homilies on First and Second Corinthians', 'grc'),
  fathers('npnf1', 13, 'St. Chrysostom: Homilies on Galatians to Philemon', 'grc'),
  fathers('npnf2', 1, 'Eusebius: Church History, Life of Constantine', 'grc'),
  fathers('npnf2', 2, 'Socrates and Sozomenus: Church Histories', 'grc'),
  fathers('npnf2', 3, 'Theodoret, Jerome, Gennadius, Rufinus: Historical Writings', 'grc'),
  fathers('npnf2', 4, 'St. Athanasius: Select Works and Letters', 'grc'),
  fathers('npnf2', 5, 'Gregory of Nyssa: Dogmatic Treatises', 'grc'),
  fathers('npnf2', 6, 'St. Jerome: Letters and Select Works', 'la'),
  fathers('npnf2', 8, 'St. Basil: Letters and Select Works', 'grc'),
  fathers('npnf2', 9, 'St. Hilary of Poitiers, John of Damascus', 'la'),
  fathers('npnf2', 10, 'St. Ambrose: Select Works and Letters', 'la'),
  fathers('npnf2', 11, 'Sulpitius Severus, Vincent of Lerins, John Cassian', 'la'),
  fathers('npnf2', 12, 'Leo the Great, Gregory the Great (Part I)', 'la'),
  fathers('npnf2', 13, 'Gregory the Great (Part II), Ephraim Syrus, Aphrahat', 'la'),
  fathers('npnf2', 14, 'The Seven Ecumenical Councils', 'grc'),
  ...(
    [
      [1, 'The History of Creeds'],
      [2, 'The Greek and Latin Creeds, with Translations'],
      [3, 'The Evangelical Protestant Creeds, with Translations'],
    ] as const
  ).map(([vol, part]) =>
    ccel('schaff', `creeds${vol}`, {
      title: `The Creeds of Christendom, Volume ${vol}: ${part}`,
      kind: 'theology',
      date: '1877',
      author: 'Philip Schaff',
      abbr: `Schaff Creeds ${vol}`,
    }),
  ),
  ...(
    [
      [1, 'Apostolic Christianity, A.D. 1–100'],
      [2, 'Ante-Nicene Christianity, A.D. 100–325'],
      [3, 'Nicene and Post-Nicene Christianity, A.D. 311–600'],
    ] as const
  ).map(([vol, period]) =>
    ccel('schaff', `hcc${vol}`, {
      title: `History of the Christian Church, Volume ${vol}: ${period}`,
      kind: 'theology',
      date: '1882–1910',
      author: 'Philip Schaff',
      abbr: `Schaff HCC ${vol}`,
    }),
  ),
];

CATALOGUE.push(...WAVE_FIVE);

/**
 * Wave six: early church writings from Project Gutenberg, mostly volumes of
 * the Ante-Nicene Christian Library (Edinburgh, 1867–1872) and other
 * translations published before 1931 by translators who died before 1956.
 * Unlike the CCEL volumes these are shared with every account.
 */
const father = (lang: string) => ({ kind: 'patristic' as const, lang });

const WAVE_SIX: CatalogueEntry[] = [
  pg(42053, 'didache', {
    ...father('grc'),
    title: 'The Teaching of the Twelve Apostles (Didache), Greek and English',
    author: 'Roswell D. Hitchcock and Francis Brown (eds.)',
    died: 1916,
    date: '1884',
    abbr: 'Didache',
  }),
  pg(77576, 'apostolic-fathers', {
    ...father('grc'),
    title: 'The Writings of the Apostolic Fathers',
    author: 'Clement, Ignatius, Polycarp, Hermas, Papias',
    died: 155,
    date: '1867 (Ante-Nicene Christian Library 1)',
    abbr: 'Apost. Fathers',
    editor: 'translators Roberts, Donaldson and Crombie died by 1915',
  }),
  pg(71937, 'clement-alex-1', {
    ...father('grc'),
    title: 'The Writings of Clement of Alexandria, Volume 1',
    author: 'Clement of Alexandria',
    died: 215,
    date: '1867',
    abbr: 'Clem. Alex. 1',
    editor: 'translator William Wilson died 1875',
  }),
  pg(73020, 'clement-alex-2', {
    ...father('grc'),
    title: 'The Writings of Clement of Alexandria, Volume 2',
    author: 'Clement of Alexandria',
    died: 215,
    date: '1869',
    abbr: 'Clem. Alex. 2',
    editor: 'translator William Wilson died 1875',
  }),
  pg(70561, 'origen-1', {
    ...father('grc'),
    title: 'The Writings of Origen, Volume 1',
    author: 'Origen',
    died: 254,
    date: '1869',
    abbr: 'Origen 1',
    editor: 'translator Frederick Crombie died 1889',
  }),
  pg(70693, 'origen-2', {
    ...father('grc'),
    title: 'The Writings of Origen, Volume 2 (Against Celsus)',
    author: 'Origen',
    died: 254,
    date: '1872',
    abbr: 'Origen 2',
    editor: 'translators Crombie and Cairns died by 1889',
  }),
  pg(65478, 'hippolytus-1', {
    ...father('grc'),
    title: 'Philosophumena, or The Refutation of All Heresies, Volume 1',
    author: 'Hippolytus',
    died: 236,
    date: '1921',
    abbr: 'Hippol. Ref. 1',
    editor: 'translator Francis Legge died 1922',
  }),
  pg(67116, 'hippolytus-2', {
    ...father('grc'),
    title: 'Philosophumena, or The Refutation of All Heresies, Volume 2',
    author: 'Hippolytus',
    died: 236,
    date: '1921',
    abbr: 'Hippol. Ref. 2',
    editor: 'translator Francis Legge died 1922',
  }),
  pg(3296, 'augustine-confessions', {
    ...father('la'),
    title: 'The Confessions',
    author: 'Augustine of Hippo',
    died: 430,
    date: '1838 (Pusey translation)',
    abbr: 'Conf.',
    editor: 'translator E. B. Pusey died 1882',
  }),
  pg(45304, 'augustine-city-1', {
    ...father('la'),
    title: 'The City of God, Volume 1',
    author: 'Augustine of Hippo',
    died: 430,
    date: '1871',
    abbr: 'City of God 1',
    editor: 'editor Marcus Dods died 1909',
  }),
  pg(45305, 'augustine-city-2', {
    ...father('la'),
    title: 'The City of God, Volume 2',
    author: 'Augustine of Hippo',
    died: 430,
    date: '1871',
    abbr: 'City of God 2',
    editor: 'editor Marcus Dods died 1909',
  }),
  pg(62447, 'chrysostom-leaves', {
    ...father('grc'),
    title: 'Leaves from St. John Chrysostom',
    author: 'John Chrysostom',
    died: 407,
    date: '1889',
    abbr: 'Chrys. Leaves',
    editor: 'translator Mary H. Allies died 1927',
  }),
  pg(14328, 'boethius-consolation', {
    ...father('la'),
    title: 'The Consolation of Philosophy',
    author: 'Boethius',
    died: 525,
    date: '1897 (H. R. James translation)',
    abbr: 'Consolation',
    editor: 'translator H. R. James died 1931',
  }),
  pg(57119, 'beaven-irenaeus', {
    kind: 'theology',
    title: 'An Account of the Life and Writings of S. Irenaeus',
    author: 'James Beaven',
    died: 1875,
    date: '1841',
    abbr: 'Beaven, Irenaeus',
  }),
  pg(27707, 'forbes-athanasius', {
    kind: 'theology',
    title: 'Saint Athanasius, the Father of Orthodoxy',
    author: 'F. A. Forbes',
    died: 1936,
    date: '1919',
    abbr: 'Forbes, Athanasius',
  }),
  ...(
    [
      [2848, 'antiquities', 'Antiquities of the Jews', 'Ant.'],
      [2850, 'wars', 'The Wars of the Jews', 'War'],
      [2849, 'apion', 'Against Apion', 'Ag. Ap.'],
      [2846, 'life', 'The Life of Flavius Josephus', 'Life'],
    ] as const
  ).map(([id, slug, title, abbr]) =>
    pg(id, `josephus-${slug}`, {
      kind: 'theology',
      lang: 'grc',
      title,
      author: 'Flavius Josephus',
      died: 100,
      date: '1737 (Whiston translation)',
      abbr,
      editor: 'translator William Whiston died 1752',
    }),
  ),
  pg(18377, 'gwatkin-arian', {
    kind: 'theology',
    title: 'The Arian Controversy',
    author: 'H. M. Gwatkin',
    died: 1916,
    date: '1889',
    abbr: 'Gwatkin, Arian',
  }),
  pg(35110, 'newman-development', {
    kind: 'theology',
    title: 'An Essay on the Development of Christian Doctrine',
    author: 'John Henry Newman',
    died: 1890,
    date: '1845',
    abbr: 'Newman, Development',
  }),
];

CATALOGUE.push(...WAVE_SIX);

/**
 * Wave seven: early church history from Internet Archive scans, books that
 * neither Project Gutenberg nor CCEL has. Text comes from the scans' text
 * recognition. (Budge's Paradise of the Holy Fathers, 1907, was tried and
 * left out: its blackletter headings come through as nonsense.)
 */
const historyScan = (
  id: string,
  key: string,
  w: Parameters<typeof archive>[2],
  pdf: Parameters<typeof archive>[3],
): CatalogueEntry => {
  const e = archive(id, key, w, pdf);
  return { ...e, work: { ...e.work, kind: 'theology' } };
};

const GWATKIN = { author: 'H. M. Gwatkin', died: 1916 };

const WAVE_SEVEN: CatalogueEntry[] = [
  historyScan(
    'earlychurchhisto01gwatuoft',
    'gwatkin-early-church-1',
    {
      ...GWATKIN,
      title: 'Early Church History to A.D. 313, Volume I',
      date: '1909',
      abbr: 'Gwatkin ECH 1',
      edition: 'Macmillan, London, 1909 (University of Toronto copy)',
    },
    {
      textFrom: 18,
      textTo: 324,
      chapter: '^CHAPTER\\b',
      titles: [
        'Church History in General',
        'The Decay of Ancient Religion',
        'The Roman Empire',
        'The Apostolic Age',
        'The Neronian Persecution',
        'The Flavian Period',
        'Trajan',
        'Hadrian and Antoninus Pius',
        'Marcus Aurelius Antoninus',
        'Commodus',
        'The Apologists',
        'Christian Life',
        'The Churches and the Church',
      ].map((t, i) => `${ROMAN[i]}. ${t}`),
    },
  ),
  historyScan(
    'earlychurchhisto02gwatuoft',
    'gwatkin-early-church-2',
    {
      ...GWATKIN,
      title: 'Early Church History to A.D. 313, Volume II',
      date: '1909 (second edition 1912)',
      abbr: 'Gwatkin ECH 2',
      edition: 'Second edition, Macmillan, London, 1912 (University of Toronto copy)',
    },
    {
      textFrom: 12,
      textTo: 382,
      chapter: '^CHAPTER\\b',
      titles: [
        'Jewish Influences',
        'Gnosticism',
        'Montanism',
        'Irenaeus',
        'The Eastern Emperors',
        'The School of Alexandria',
        'Origen',
        'The Roman Church',
        'Africa: Tertullian',
        'Decius and Valerian',
        'The Discipline Questions',
        'The Long Peace',
        'The Great Persecution',
      ].map((t, i) => `${ROMAN[i + 13]}. ${t}`),
    },
  ),
  historyScan(
    'thechurchinthero00ramsuoft',
    'ramsay-church-roman-empire',
    {
      title: 'The Church in the Roman Empire before A.D. 170',
      date: '1893',
      author: 'W. M. Ramsay',
      died: 1939,
      abbr: 'Ramsay, Church',
      edition: 'Hodder and Stoughton, London, 1893 (University of Toronto copy)',
    },
    {
      textFrom: 22,
      textTo: 510,
      chapter: '^CHAPTER\\b',
      titles: [
        'General',
        'Localities of the First Journey',
        'The First Journey as a Narrative of Travel',
        'The Second Journey',
        'The Third Journey',
        'The Epistle to the Galatians',
        'St. Paul at Ephesus',
        "The Original Authority for St. Paul's Journeys: Value and Text",
        'Subject and Method',
        "Pliny's Report and Trajan's Rescript",
        'The Action of Nero towards the Christians',
        'The Flavian Policy towards the Church',
        'Christian Authorities for the Flavian Period',
        'The Policy of Hadrian, Pius, and Marcus',
        'Cause and Extent of Persecution',
        'The Acta of Paul and Thekla',
        'The Church from 120 to 170 A.D.',
        'Glycerius the Deacon',
        'The Miracle at Khonai',
      ].map((t, i) => `${ROMAN[i]}. ${t}`),
    },
  ),
];

CATALOGUE.push(...WAVE_SEVEN);

/** Wave eight: public-domain Bibles in Spanish and Japanese, from eBible.org. */
const WAVE_EIGHT: CatalogueEntry[] = [
  {
    key: 'spa-rv1909',
    format: 'usfm-zip',
    sourceUrl: ebible('spaRV1909'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The Holy Bible', 'hbo'),
    edition: {
      title: 'Santa Biblia — Reina-Valera 1909',
      abbreviation: 'RV1909',
      language: 'es',
      ftsConfig: 'spanish',
      versification: 'KJV',
      publicationYear: 1909,
      publisher: 'eBible.org',
    },
    rights: {
      status: 'public_domain',
      basis: 'Published 1909; eBible.org marks it Public Domain',
    },
  },
  {
    key: 'jpn-freedom',
    format: 'usfm-zip',
    sourceUrl: ebible('jpnm'),
    terms: { inZip: 'copr.htm' },
    work: scripture('The Holy Bible', 'hbo'),
    edition: {
      title: 'フリーダム・バイブル (Japanese Freedom Bible)',
      abbreviation: 'JFB',
      language: 'ja',
      // Postgres has no Japanese word splitter; search by meaning covers it.
      ftsConfig: 'simple',
      versification: 'KJV',
      publisher: 'eBible.org',
    },
    rights: {
      status: 'public_domain',
      basis: 'Dedicated to the public domain; eBible.org marks it Public Domain',
    },
  },
];

CATALOGUE.push(...WAVE_EIGHT);

/**
 * Wave nine: the Reformation and the Puritans, the revivals of the eighteenth
 * and nineteenth centuries, and the missionaries and writers on prayer that
 * followed. Two medieval forerunners (Hus, Thomas à Kempis) begin it.
 */
const LUTHER = { author: 'Martin Luther', died: 1546, kind: 'theology' as const };
const BOUNDS = { author: 'E. M. Bounds', died: 1913, kind: 'theology' as const };
const DAUBIGNE = { author: 'J. H. Merle d’Aubigné', died: 1872, kind: 'theology' as const };
const WAVE_NINE: CatalogueEntry[] = [
  pg(1653, 'kempis-imitation', {
    kind: 'theology',
    title: 'The Imitation of Christ',
    author: 'Thomas à Kempis',
    died: 1471,
    date: 'c. 1418–1427',
    abbr: 'Imitation',
    lang: 'la',
  }),
  pg(77359, 'hus-letters', {
    kind: 'theology',
    title: 'Letters of John Huss, Written during His Exile and Imprisonment',
    author: 'Jan Hus',
    died: 1415,
    date: '1412–1415',
    abbr: 'Hus, Letters',
    lang: 'la',
  }),
  pg(1549, 'luther-galatians', {
    ...LUTHER,
    kind: 'commentary',
    title: 'Commentary on the Epistle to the Galatians',
    date: '1535',
    abbr: 'Luther, Galatians',
    lang: 'la',
    editor: 'translated by Theodore Graebner, who died 1950',
  }),
  pg(1911, 'luther-liberty', {
    ...LUTHER,
    title: 'Concerning Christian Liberty',
    date: '1520',
    abbr: 'Luther, Liberty',
    lang: 'la',
  }),
  pg(418, 'luther-good-works', {
    ...LUTHER,
    title: 'A Treatise on Good Works',
    date: '1520',
    abbr: 'Luther, Good Works',
    lang: 'de',
  }),
  pg(31604, 'luther-works-1', {
    ...LUTHER,
    title: 'Works of Martin Luther, Volume 1',
    date: '1517–1520',
    abbr: 'Luther, Works 1',
    lang: 'de',
  }),
  pg(34904, 'luther-works-2', {
    ...LUTHER,
    title: 'Works of Martin Luther, Volume 2',
    date: '1520',
    abbr: 'Luther, Works 2',
    lang: 'de',
  }),
  pg(1670, 'luther-small-catechism', {
    ...LUTHER,
    title: 'The Small Catechism',
    date: '1529',
    abbr: 'Luther, Small Catechism',
    lang: 'de',
  }),
  pg(1722, 'luther-large-catechism', {
    ...LUTHER,
    title: 'The Large Catechism',
    date: '1529',
    abbr: 'Luther, Large Catechism',
    lang: 'de',
    editor: 'translated by F. Bente and W. H. T. Dau, who died 1930 and 1944',
  }),
  pg(272, 'luther-translating', {
    ...LUTHER,
    title: 'An Open Letter on Translating',
    date: '1530',
    abbr: 'Luther, Translating',
    lang: 'de',
  }),
  pg(48193, 'luther-genesis-1', {
    ...LUTHER,
    kind: 'commentary',
    title: 'Commentary on Genesis, Volume 1: Luther on the Creation',
    date: '1535–1545',
    abbr: 'Luther, Genesis 1',
    lang: 'la',
    editor: 'translated by John Nicholas Lenker, who died 1929',
  }),
  pg(27978, 'luther-genesis-2', {
    ...LUTHER,
    kind: 'commentary',
    title: 'Commentary on Genesis, Volume 2: Luther on Sin and the Flood',
    date: '1535–1545',
    abbr: 'Luther, Genesis 2',
    lang: 'la',
    editor: 'translated by John Nicholas Lenker, who died 1929',
  }),
  pg(9841, 'luther-table-talk', {
    ...LUTHER,
    title: 'Table Talk',
    date: '1531–1544 (published 1566)',
    abbr: 'Luther, Table Talk',
    lang: 'de',
  }),
  pg(275, 'melanchthon-augsburg', {
    kind: 'theology',
    title: 'The Augsburg Confession',
    author: 'Philip Melanchthon',
    died: 1560,
    date: '1530',
    abbr: 'Augsburg Confession',
    lang: 'de',
  }),
  pg(45001, 'calvin-institutes-1', {
    kind: 'theology',
    title: 'Institutes of the Christian Religion, Volume 1',
    author: 'John Calvin',
    died: 1564,
    date: '1559 (final edition)',
    abbr: 'Calvin, Institutes 1',
    lang: 'la',
    editor: 'translated by John Allen, who died 1839',
  }),
  pg(64392, 'calvin-institutes-2', {
    kind: 'theology',
    title: 'Institutes of the Christian Religion, Volume 2',
    author: 'John Calvin',
    died: 1564,
    date: '1559 (final edition)',
    abbr: 'Calvin, Institutes 2',
    lang: 'la',
    editor: 'translated by John Allen, who died 1839',
  }),
  pg(45423, 'calvin-letters-1', {
    kind: 'theology',
    title: 'Letters of John Calvin, Volume 1',
    author: 'John Calvin',
    died: 1564,
    date: '1528–1545',
    abbr: 'Calvin, Letters 1',
    lang: 'la',
  }),
  pg(2458, 'latimer-sermons', {
    kind: 'theology',
    title: 'Sermons on the Card, and Other Discourses',
    author: 'Hugh Latimer',
    died: 1555,
    date: '1529–1552',
    abbr: 'Latimer, Sermons',
  }),
  pg(48250, 'knox-reformation', {
    kind: 'theology',
    title: 'The History of the Reformation of Religion in Scotland',
    author: 'John Knox',
    died: 1572,
    date: 'c. 1559–1566',
    abbr: 'Knox, Reformation',
  }),
  pg(22400, 'foxe-martyrs', {
    kind: 'theology',
    title: 'Foxe’s Book of Martyrs',
    author: 'John Foxe',
    died: 1587,
    date: '1563',
    abbr: 'Foxe, Martyrs',
  }),
  pg(42557, 'rutherford-letters', {
    kind: 'theology',
    title: 'Letters of Samuel Rutherford',
    author: 'Samuel Rutherford',
    died: 1661,
    date: '1627–1661 (published 1664)',
    abbr: 'Rutherford, Letters',
  }),
  pg(58135, 'baxter-saints-rest', {
    kind: 'theology',
    title: 'The Saints’ Everlasting Rest',
    author: 'Richard Baxter',
    died: 1691,
    date: '1650',
    abbr: 'Baxter, Saints’ Rest',
  }),
  pg(53527, 'charnock-attributes', {
    kind: 'theology',
    title: 'The Existence and Attributes of God',
    author: 'Stephen Charnock',
    died: 1680,
    date: '1682',
    abbr: 'Charnock, Attributes',
  }),
  pg(5657, 'lawrence-presence', {
    kind: 'theology',
    title: 'The Practice of the Presence of God',
    author: 'Brother Lawrence',
    died: 1691,
    date: '1692',
    abbr: 'Brother Lawrence',
    lang: 'fr',
  }),
  pg(77034, 'whitefield-sermons-1', {
    kind: 'theology',
    title: 'Sermons, Volume 1 (Works, Volume 5)',
    author: 'George Whitefield',
    died: 1770,
    date: '1739–1770',
    abbr: 'Whitefield, Sermons 1',
  }),
  pg(77041, 'whitefield-sermons-2', {
    kind: 'theology',
    title: 'Sermons, Volume 2 (Works, Volume 6)',
    author: 'George Whitefield',
    died: 1770,
    date: '1739–1770',
    abbr: 'Whitefield, Sermons 2',
  }),
  ccel('finney', 'revivals', {
    kind: 'theology',
    title: 'Lectures on Revivals of Religion',
    author: 'Charles G. Finney',
    date: '1835',
    abbr: 'Finney, Revivals',
  }),
  pg(61062, 'hood-great-revival', {
    kind: 'theology',
    title: 'The Great Revival of the Eighteenth Century',
    author: 'Edwin Paxton Hood',
    died: 1885,
    date: '1881',
    abbr: 'Hood, Great Revival',
  }),
  pg(70497, 'tyerman-oxford-methodists', {
    kind: 'theology',
    title: 'The Oxford Methodists',
    author: 'Luke Tyerman',
    died: 1889,
    date: '1873',
    abbr: 'Tyerman, Oxford Methodists',
  }),
  ...(
    [
      [40858, 1],
      [41470, 2],
      [41253, 3],
      [40971, 4],
      [41484, 5],
    ] as const
  ).map(([id, n]) =>
    pg(id, `daubigne-reformation-${n}`, {
      ...DAUBIGNE,
      title: `History of the Reformation of the Sixteenth Century, Volume ${n}`,
      date: '1835–1853',
      abbr: `D’Aubigné, Reformation ${n}`,
      lang: 'fr',
    }),
  ),
  pg(40615, 'lindsay-reformation-1', {
    kind: 'theology',
    title: 'A History of the Reformation, Volume 1',
    author: 'Thomas M. Lindsay',
    died: 1914,
    date: '1906',
    abbr: 'Lindsay, Reformation 1',
  }),
  pg(40798, 'lindsay-reformation-2', {
    kind: 'theology',
    title: 'A History of the Reformation, Volume 2',
    author: 'Thomas M. Lindsay',
    died: 1914,
    date: '1907',
    abbr: 'Lindsay, Reformation 2',
  }),
  pg(11449, 'carey-enquiry', {
    kind: 'theology',
    title:
      'An Enquiry into the Obligations of Christians to Use Means for the Conversion of the Heathens',
    author: 'William Carey',
    died: 1834,
    date: '1792',
    abbr: 'Carey, Enquiry',
  }),
  pg(15251, 'bonar-mcheyne', {
    kind: 'theology',
    title: 'The Biography of Robert Murray M’Cheyne',
    author: 'Andrew A. Bonar',
    died: 1892,
    date: '1844',
    abbr: 'Bonar, M’Cheyne',
  }),
  pg(28025, 'paton-story', {
    kind: 'theology',
    title: 'The Story of John G. Paton: Thirty Years among South Sea Cannibals',
    author: 'John G. Paton',
    died: 1907,
    date: '1892',
    abbr: 'Paton, Story',
    editor: 'edited by James Paton, who died 1906',
  }),
  pg(6669, 'booth-godliness', {
    kind: 'theology',
    title: 'Godliness',
    author: 'Catherine Booth',
    died: 1890,
    date: '1881',
    abbr: 'Booth, Godliness',
  }),
  pg(65115, 'bounds-power', {
    ...BOUNDS,
    title: 'Power through Prayer',
    date: '1912',
    abbr: 'Bounds, Power',
  }),
  pg(66112, 'bounds-purpose', {
    ...BOUNDS,
    title: 'Purpose in Prayer',
    date: '1920',
    abbr: 'Bounds, Purpose',
  }),
  pg(70657, 'bounds-praying-men', {
    ...BOUNDS,
    title: 'Prayer and Praying Men',
    date: '1921',
    abbr: 'Bounds, Praying Men',
  }),
  pg(73032, 'bounds-reality', {
    ...BOUNDS,
    title: 'The Reality of Prayer',
    date: '1924',
    abbr: 'Bounds, Reality',
  }),
  pg(73271, 'bounds-essentials', {
    ...BOUNDS,
    title: 'The Essentials of Prayer',
    date: '1925',
    abbr: 'Bounds, Essentials',
  }),
  pg(26033, 'goforth-answers-prayer', {
    kind: 'theology',
    title: 'How I Know God Answers Prayer',
    author: 'Rosalind Goforth',
    died: 1942,
    date: '1921',
    abbr: 'Goforth, Answers Prayer',
  }),
  pg(29426, 'carmichael-things-as-they-are', {
    kind: 'theology',
    title: 'Things as They Are: Mission Work in Southern India',
    author: 'Amy Carmichael',
    died: 1951,
    date: '1903',
    abbr: 'Carmichael, Things as They Are',
  }),
];
CATALOGUE.push(...WAVE_NINE);

/**
 * Wave ten: missions, and the healing and revival writers of the late 1800s
 * and early 1900s (the people Roberts Liardon's God's Generals tells of)
 * whose own books are now public domain.
 */
const PATON = {
  author: 'John G. Paton',
  died: 1907,
  kind: 'theology' as const,
  editor: 'edited by James Paton (died 1906)',
};
const ETTER = { author: 'Maria Woodworth-Etter', died: 1924 };
const FOX = {
  author: 'George Fox',
  died: 1691,
  kind: 'theology' as const,
  editor: 'introduction by Daniel Pickard (died 1905)',
};
const WAVE_TEN: CatalogueEntry[] = [
  pg(2056, 'smith-carey', {
    kind: 'theology',
    title: 'The Life of William Carey, Shoemaker and Missionary',
    author: 'George Smith',
    died: 1919,
    date: '1885',
    abbr: 'Smith, Carey',
  }),
  pg(35873, 'smith-martyn', {
    kind: 'theology',
    title: 'Henry Martyn, Saint and Scholar',
    author: 'George Smith',
    died: 1919,
    date: '1892',
    abbr: 'Smith, Martyn',
  }),
  pg(76355, 'aloe-duff', {
    kind: 'theology',
    title: 'The Story of Dr. Duff',
    author: 'A. L. O. E. (Charlotte Maria Tucker)',
    died: 1893,
    date: '1890',
    abbr: 'Story of Dr. Duff',
  }),
  pg(29427, 'carmichael-lotus-buds', {
    kind: 'theology',
    title: 'Lotus Buds',
    author: 'Amy Carmichael',
    died: 1951,
    date: '1909',
    abbr: 'Carmichael, Lotus Buds',
  }),
  pg(70894, 'judson-life', {
    kind: 'theology',
    title: 'The Life of Adoniram Judson',
    author: 'Edward Judson',
    died: 1914,
    date: '1883',
    abbr: 'Life of Judson',
  }),
  pg(31525, 'gilmour-mongolia', {
    kind: 'theology',
    title: 'James Gilmour of Mongolia: His Diaries, Letters, and Reports',
    author: 'James Gilmour',
    died: 1891,
    date: '1892',
    abbr: 'Gilmour of Mongolia',
    editor: 'edited by Richard Lovett (died 1904)',
  }),
  pg(43514, 'goforth-chinese-diamonds', {
    kind: 'theology',
    title: 'Chinese Diamonds for the King of Kings',
    author: 'Rosalind Goforth',
    died: 1942,
    date: '1920',
    abbr: 'Chinese Diamonds',
  }),
  pg(1039, 'livingstone-travels', {
    kind: 'theology',
    title: 'Missionary Travels and Researches in South Africa',
    author: 'David Livingstone',
    died: 1873,
    date: '1857',
    abbr: 'Livingstone, Travels',
  }),
  pg(8906, 'livingstone-slessor', {
    kind: 'theology',
    title: 'Mary Slessor of Calabar: Pioneer Missionary',
    author: 'W. P. Livingstone',
    died: 1950,
    date: '1915',
    abbr: 'Mary Slessor',
  }),
  pg(71542, 'paton-missionary-1', {
    ...PATON,
    title: 'John G. Paton, Missionary to the New Hebrides, Volume 1',
    date: '1889',
    abbr: 'Paton 1',
  }),
  pg(75800, 'paton-missionary-2', {
    ...PATON,
    title: 'John G. Paton, Missionary to the New Hebrides, Volume 2',
    date: '1889',
    abbr: 'Paton 2',
  }),
  pg(74994, 'paton-missionary-3', {
    ...PATON,
    title: 'John G. Paton, Missionary to the New Hebrides, Volume 3',
    date: '1898',
    abbr: 'Paton 3',
  }),
  pg(17694, 'chalmers-new-guinea', {
    kind: 'theology',
    title: 'Adventures in New Guinea',
    author: 'James Chalmers',
    died: 1901,
    date: '1886',
    abbr: 'Chalmers, New Guinea',
  }),
  pg(4952, 'yonge-patteson', {
    kind: 'theology',
    title: 'Life of John Coleridge Patteson, Missionary Bishop of the Melanesian Islands',
    author: 'Charlotte M. Yonge',
    died: 1901,
    date: '1874',
    abbr: 'Life of Patteson',
  }),
  pg(79004, 'adams-eliot', {
    kind: 'theology',
    title: 'The Life of John Eliot',
    author: 'Nehemiah Adams',
    died: 1878,
    date: '1847',
    abbr: 'Life of Eliot',
  }),
  pg(75559, 'fox-journal-1', {
    ...FOX,
    title: 'The Journal of George Fox, Volume 1',
    date: '1694',
    abbr: 'Fox, Journal 1',
  }),
  pg(75590, 'fox-journal-2', {
    ...FOX,
    title: 'The Journal of George Fox, Volume 2',
    date: '1694',
    abbr: 'Fox, Journal 2',
  }),
  archive(
    'autobiographyofp0000unse',
    'cartwright-autobiography',
    {
      title: 'Autobiography of Peter Cartwright, the Backwoods Preacher',
      date: '1856',
      author: 'Peter Cartwright',
      died: 1872,
      abbr: 'Cartwright',
      edition: 'New York, 1857',
    },
    { textFrom: 22, textTo: 530, chapter: '^CHAPTER\\s+[IVXL1]+' },
  ),
  archive(
    'actsofholyghosto0000ette',
    'etter-acts',
    {
      ...ETTER,
      title: 'Acts of the Holy Ghost',
      date: '1912',
      abbr: 'Acts of the Holy Ghost',
      edition: 'Dallas, 1912',
    },
    { textFrom: 24, textTo: 583, chapter: '^CHAPTER\\s+[IVXLC]+' },
  ),
  archive(
    'signswondersgodw0000wood',
    'etter-signs-wonders',
    {
      ...ETTER,
      title: 'Signs and Wonders God Wrought in the Ministry for Forty Years',
      date: '1916',
      abbr: 'Signs and Wonders',
      edition: 'Indianapolis, 1916',
    },
    { textFrom: 24, textTo: 590, chapter: '^_?\\s*CHAPTER\\s+[IVXLC]+' },
  ),
  archive(
    'ministryofhealin00gord',
    'gordon-ministry-healing',
    {
      title: 'The Ministry of Healing: Miracles of Cure in All Ages',
      date: '1882',
      author: 'A. J. Gordon',
      died: 1895,
      abbr: 'Ministry of Healing',
      edition: 'Boston, 1882',
    },
    { textFrom: 12, textTo: 248 },
  ),
  archive(
    'christhealerserm00bosw_0',
    'bosworth-christ-healer',
    {
      title: 'Christ the Healer: Sermons on Divine Healing',
      date: '1924',
      author: 'F. F. Bosworth',
      died: 1958,
      abbr: 'Christ the Healer',
      edition: 'First edition, 1924 (Library of Congress copy)',
    },
    { textFrom: 14, textTo: 203 },
  ),
  archive(
    'secretsofvictory00montrich',
    'montgomery-secrets-victory',
    {
      title: 'Secrets of Victory',
      date: '1921',
      author: 'Carrie Judd Montgomery',
      died: 1946,
      abbr: 'Secrets of Victory',
      edition: 'Oakland, 1921',
    },
    { textFrom: 8, textTo: 170, chapter: '^CHAPTER\\s+[IVXL]+' },
  ),
  archive(
    'americanfirstfru00leavrich',
    'dowie-first-fruits',
    {
      title: 'American First-Fruits',
      date: '1889',
      author: 'John Alexander Dowie',
      died: 1907,
      abbr: 'American First-Fruits',
      edition: 'Second edition, San Francisco, 1889',
    },
    { textFrom: 9, textTo: 153 },
  ),
  archive(
    'MN41536ucmf_1',
    'stead-welsh-revival',
    {
      title: 'The Welsh Revival',
      date: '1905',
      author: 'W. T. Stead',
      died: 1912,
      abbr: 'Stead, Welsh Revival',
      edition: 'Boston, 1905',
    },
    { textFrom: 16, textTo: 100, chapter: '^CHAPTER\\s+[IVX]+' },
  ),
  archive(
    'lessons-of-the-welsh-revival-g-campbell-morgan',
    'morgan-welsh-revival',
    {
      title: 'Lessons of the Welsh Revival',
      date: '1905',
      author: 'G. Campbell Morgan',
      died: 1945,
      abbr: 'Morgan, Welsh Revival',
      edition: '1905 text, reprinted 2022',
    },
    {
      textFrom: 6,
      textTo: 39,
      chapter: '^CHAPTER \\d+',
      titles: [
        'Lessons of the Welsh Revival',
        'It Is Pentecost Continued',
        'Evan Roberts',
        'Particularities of This Movement',
        'What Is the Origin of the Movement?',
        'Down in One of the Mines',
        'The Essential Notes',
        'The Effects Produced upon the Converts',
        'Our Own Lessons',
        'The Great Values of This Movement',
        'The Church of God Needs Three Things',
        'The True Attitude',
      ],
    },
    'Lessons-of-the-Welsh-Revival-Print.pdf',
  ),
  archive(
    'storyofwelshrevi0000unse',
    'welsh-revival-eyewitnesses',
    {
      title: 'The Story of the Welsh Revival as Told by Eyewitnesses',
      date: '1905',
      author: 'Evan Roberts, G. Campbell Morgan, W. T. Stead and others',
      died: 1951,
      abbr: 'Welsh Revival Eyewitnesses',
      edition: 'New York: Fleming H. Revell, 1905',
    },
    { textFrom: 14, textTo: 103 },
  ),
];
CATALOGUE.push(...WAVE_TEN);

arrangeShelves(CATALOGUE);

export const catalogueEntry = (key: string) => CATALOGUE.find((e) => e.key === key);
