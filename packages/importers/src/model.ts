import type { LineBox } from '@rlw/core';
/**
 * The neutral shape every importer produces, whatever the source format.
 * Offsets are Unicode code points over NFC text, as everywhere else.
 */
export interface Span {
  start: number;
  end: number;
  /** 'added' (translator's addition), 'words_of_jesus', 'divine_name', 'italic',
   *  'bold', 'small_caps', 'scripture', 'note', 'break', 'heading', ... */
  type: string;
  attrs?: Record<string, string | number>;
}

export interface ImportedSection {
  key: string;
  parentKey: string | null;
  kind: string;
  label: string | null;
  title: string | null;
  canonRef: string | null;
}

export interface ImportedPassage {
  key: string;
  sectionKey: string;
  kind: 'verse' | 'paragraph' | 'heading' | 'line' | 'note' | 'block';
  text: string;
  markup: Span[];
  canonRef: string | null;
  /** Inclusive canonical ordinals [first, last] for Bible verses. */
  canon: [number, number] | null;
  /** Indexes into `pages`; null when the source has no page information. */
  pageStart: number | null;
  pageEnd: number | null;
  pageBreaks: { offset: number; page_index: number }[];
  /**
   * Where the passage's lines sit on the page (PDFs, 3.1): for each line, the
   * code-point range of the passage text it holds and its box in PDF points,
   * from the page's top left: [x, y, width, height].
   */
  geometry?: LineBox[];
  /** Text recognition's mean confidence for the passage, 0–1 (scans, 3.2). */
  ocrConfidence?: number;
}

export type { LineBox } from '@rlw/core';

export interface ImportedEdition {
  sections: ImportedSection[];
  passages: ImportedPassage[];
  /** Printed page labels in order ('i', 'iii', '1', ...), for page-cited sources. */
  pages: string[];
  /** Each page's size in PDF points [width, height], when known (PDFs). */
  pageSizes?: [number, number][];
  /** Text recognition's mean confidence for each page, 0–1 (scans, 3.2). */
  pageConfidence?: (number | null)[];
  warnings: string[];
}
