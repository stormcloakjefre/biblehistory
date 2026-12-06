/**
 * Bible books: canonical number (the BBB in BBCCCVVV ordinals), OSIS id,
 * USFM code, English name. Protestant canonical order for 1–66, then the
 * deuterocanonical / Septuagint books from 67. Seeded into library.bible_book
 * by migration 0004; keep the two in step.
 */
export interface BibleBook {
  num: number;
  osis: string;
  usfm: string;
  name: string;
  testament: 'OT' | 'NT' | 'DC';
}

const OT: [string, string, string][] = [
  ['Gen', 'GEN', 'Genesis'],
  ['Exod', 'EXO', 'Exodus'],
  ['Lev', 'LEV', 'Leviticus'],
  ['Num', 'NUM', 'Numbers'],
  ['Deut', 'DEU', 'Deuteronomy'],
  ['Josh', 'JOS', 'Joshua'],
  ['Judg', 'JDG', 'Judges'],
  ['Ruth', 'RUT', 'Ruth'],
  ['1Sam', '1SA', '1 Samuel'],
  ['2Sam', '2SA', '2 Samuel'],
  ['1Kgs', '1KI', '1 Kings'],
  ['2Kgs', '2KI', '2 Kings'],
  ['1Chr', '1CH', '1 Chronicles'],
  ['2Chr', '2CH', '2 Chronicles'],
  ['Ezra', 'EZR', 'Ezra'],
  ['Neh', 'NEH', 'Nehemiah'],
  ['Esth', 'EST', 'Esther'],
  ['Job', 'JOB', 'Job'],
  ['Ps', 'PSA', 'Psalms'],
  ['Prov', 'PRO', 'Proverbs'],
  ['Eccl', 'ECC', 'Ecclesiastes'],
  ['Song', 'SNG', 'Song of Songs'],
  ['Isa', 'ISA', 'Isaiah'],
  ['Jer', 'JER', 'Jeremiah'],
  ['Lam', 'LAM', 'Lamentations'],
  ['Ezek', 'EZK', 'Ezekiel'],
  ['Dan', 'DAN', 'Daniel'],
  ['Hos', 'HOS', 'Hosea'],
  ['Joel', 'JOL', 'Joel'],
  ['Amos', 'AMO', 'Amos'],
  ['Obad', 'OBA', 'Obadiah'],
  ['Jonah', 'JON', 'Jonah'],
  ['Mic', 'MIC', 'Micah'],
  ['Nah', 'NAM', 'Nahum'],
  ['Hab', 'HAB', 'Habakkuk'],
  ['Zeph', 'ZEP', 'Zephaniah'],
  ['Hag', 'HAG', 'Haggai'],
  ['Zech', 'ZEC', 'Zechariah'],
  ['Mal', 'MAL', 'Malachi'],
];
const NT: [string, string, string][] = [
  ['Matt', 'MAT', 'Matthew'],
  ['Mark', 'MRK', 'Mark'],
  ['Luke', 'LUK', 'Luke'],
  ['John', 'JHN', 'John'],
  ['Acts', 'ACT', 'Acts'],
  ['Rom', 'ROM', 'Romans'],
  ['1Cor', '1CO', '1 Corinthians'],
  ['2Cor', '2CO', '2 Corinthians'],
  ['Gal', 'GAL', 'Galatians'],
  ['Eph', 'EPH', 'Ephesians'],
  ['Phil', 'PHP', 'Philippians'],
  ['Col', 'COL', 'Colossians'],
  ['1Thess', '1TH', '1 Thessalonians'],
  ['2Thess', '2TH', '2 Thessalonians'],
  ['1Tim', '1TI', '1 Timothy'],
  ['2Tim', '2TI', '2 Timothy'],
  ['Titus', 'TIT', 'Titus'],
  ['Phlm', 'PHM', 'Philemon'],
  ['Heb', 'HEB', 'Hebrews'],
  ['Jas', 'JAS', 'James'],
  ['1Pet', '1PE', '1 Peter'],
  ['2Pet', '2PE', '2 Peter'],
  ['1John', '1JN', '1 John'],
  ['2John', '2JN', '2 John'],
  ['3John', '3JN', '3 John'],
  ['Jude', 'JUD', 'Jude'],
  ['Rev', 'REV', 'Revelation'],
];
const DC: [string, string, string][] = [
  ['Tob', 'TOB', 'Tobit'],
  ['Jdt', 'JDT', 'Judith'],
  ['EsthGr', 'ESG', 'Esther (Greek)'],
  ['Wis', 'WIS', 'Wisdom of Solomon'],
  ['Sir', 'SIR', 'Sirach'],
  ['Bar', 'BAR', 'Baruch'],
  ['EpJer', 'LJE', 'Letter of Jeremiah'],
  ['PrAzar', 'S3Y', 'Song of the Three Young Men'],
  ['Sus', 'SUS', 'Susanna'],
  ['Bel', 'BEL', 'Bel and the Dragon'],
  ['1Macc', '1MA', '1 Maccabees'],
  ['2Macc', '2MA', '2 Maccabees'],
  ['3Macc', '3MA', '3 Maccabees'],
  ['4Macc', '4MA', '4 Maccabees'],
  ['1Esd', '1ES', '1 Esdras'],
  ['2Esd', '2ES', '2 Esdras'],
  ['PrMan', 'MAN', 'Prayer of Manasseh'],
  ['AddPs', 'PS2', 'Psalm 151'],
  ['DanGr', 'DAG', 'Daniel (Greek)'],
];

export const BIBLE_BOOKS: readonly BibleBook[] = [
  ...OT.map(([osis, usfm, name], i) => ({
    num: i + 1,
    osis,
    usfm,
    name,
    testament: 'OT' as const,
  })),
  ...NT.map(([osis, usfm, name], i) => ({
    num: i + 40,
    osis,
    usfm,
    name,
    testament: 'NT' as const,
  })),
  ...DC.map(([osis, usfm, name], i) => ({
    num: i + 67,
    osis,
    usfm,
    name,
    testament: 'DC' as const,
  })),
];

const byUsfm = new Map(BIBLE_BOOKS.map((b) => [b.usfm, b]));
const byOsis = new Map(BIBLE_BOOKS.map((b) => [b.osis, b]));
const byNum = new Map(BIBLE_BOOKS.map((b) => [b.num, b]));

export const bookByUsfm = (code: string) => byUsfm.get(code.toUpperCase());
export const bookByOsis = (osis: string) => byOsis.get(osis);
export const bookByNum = (num: number) => byNum.get(num);
