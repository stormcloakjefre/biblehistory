/**
 * The texts this library imports, with the rights record for each one.
 * Every entry says why we may use the text (rights_basis) and the exact
 * credit to print; the importer also stores a snapshot of the source's own
 * terms at download time. Nothing here is guessed: descriptions follow what
 * the source itself says (e.g. eBible calls `hbo` "the Masoretic Text"
 * without naming the edition, so we do not call it WLC).
 */
export interface CatalogueEntry {
  key: string;
  format: 'usfm-zip' | 'thml';
  sourceUrl: string;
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
    ftsConfig: 'english' | 'simple';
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
}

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
      title:
        'NPNF¹ 7: St. Augustin: Homilies on the Gospel of John, First Epistle of John, Soliloquies',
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
      title:
        'NPNF¹ 14: St. Chrysostom: Homilies on the Gospel of St. John and the Epistle to the Hebrews',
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
      title: 'NPNF² 7: Cyril of Jerusalem, Gregory Nazianzen',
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

export const catalogueEntry = (key: string) => CATALOGUE.find((e) => e.key === key);
