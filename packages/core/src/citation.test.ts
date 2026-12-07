import { describe, expect, it } from 'vitest';
import {
  type CitationParts,
  formatCitation,
  runsToMarkdown,
  runsToText,
  sourceToCsl,
} from './citation.ts';
import { proseMirrorToMarkdown } from './markdown.ts';

const text = (c: CitationParts) => runsToText(formatCitation(c));

describe('library citations', () => {
  const bsb = {
    title: 'Berean Standard Bible',
    abbreviation: 'BSB',
    work_kind: 'scripture',
    attribution_text: null,
  };
  it('prints a Bible reference with the edition', () => {
    expect(
      text({
        kind: 'quotation',
        target: { type: 'library', label: 'John 3:16, BSB', edition: bsb },
      }),
    ).toBe('John 3:16 (BSB).');
  });
  it('adds lead-in, comment and an open-licence credit', () => {
    expect(
      text({
        kind: 'reference',
        lead_in: 'cf.',
        comment: 'emphasis added',
        target: {
          type: 'library',
          label: 'John 3:5, WEB',
          edition: { ...bsb, abbreviation: 'WEB', attribution_text: 'World English Bible.' },
        },
      }),
    ).toBe('Cf. John 3:5 (WEB); emphasis added. World English Bible.');
  });
  it('prints author and full title for other works, in italics', () => {
    const runs = formatCitation({
      kind: 'quotation',
      target: {
        type: 'library',
        label: 'NPNF1 7, Tractate 12, p. 84',
        edition: {
          title: 'Tractates on the Gospel of John',
          abbreviation: 'NPNF1 7',
          author: 'Augustine',
          work_kind: 'patristic',
        },
      },
    });
    expect(runsToText(runs)).toBe(
      'Augustine, Tractates on the Gospel of John, Tractate 12, p. 84.',
    );
    expect(runsToMarkdown(runs)).toBe(
      'Augustine, *Tractates on the Gospel of John*, Tractate 12, p. 84.',
    );
  });
});

describe('sources outside the library', () => {
  it('formats a book with locator', () => {
    expect(
      text({
        kind: 'quotation',
        locator: 'p. 34',
        target: {
          type: 'source',
          source: {
            kind: 'book',
            title: 'The Cross of Christ',
            author: 'John Stott',
            place: 'Downers Grove',
            publisher: 'IVP',
            issued: '1986',
          },
        },
      }),
    ).toBe('John Stott, The Cross of Christ (Downers Grove: IVP, 1986), p. 34.');
  });
  it('formats a chapter, an article and a web page', () => {
    expect(
      text({
        kind: 'paraphrase',
        locator: '112',
        target: {
          type: 'source',
          source: {
            kind: 'chapter',
            title: 'Grace',
            author: 'A. Writer',
            container_title: 'Essays',
            editor: 'B. Editor',
            publisher: 'Pub',
            issued: '2001',
          },
        },
      }),
    ).toBe('A. Writer, “Grace,” in Essays, ed. B. Editor (Pub, 2001), 112.');
    expect(
      text({
        kind: 'reference',
        locator: '45–47',
        target: {
          type: 'source',
          source: {
            kind: 'article',
            title: 'On Faith',
            author: 'C. Scholar',
            container_title: 'Journal of Theology',
            volume: '12',
            issue: '3',
            issued: '1999',
          },
        },
      }),
    ).toBe('C. Scholar, “On Faith,” Journal of Theology 12, no. 3 (1999): 45–47.');
    expect(
      text({
        kind: 'reference',
        target: {
          type: 'source',
          source: {
            kind: 'web',
            title: 'A Page',
            container_title: 'A Site',
            url: 'https://example.org/a',
            accessed: '2026-12-01',
          },
        },
      }),
    ).toBe('“A Page”, A Site, https://example.org/a (accessed 2026-12-01).');
  });
  it('says so when a source was deleted', () => {
    expect(text({ kind: 'reference', target: { type: 'source', source: null } })).toBe(
      'A source that has been deleted.',
    );
  });
  it('gives CSL-JSON', () => {
    expect(
      sourceToCsl('s1', { kind: 'book', title: 'T', author: 'A; B', issued: 'March 1986' }),
    ).toEqual({
      id: 's1',
      type: 'book',
      title: 'T',
      author: [{ literal: 'A' }, { literal: 'B' }],
      issued: { 'date-parts': [[1986]] },
    });
  });
});

describe('citations in Markdown', () => {
  it('become numbered footnotes', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Grace.' },
            { type: 'citation', attrs: { citationId: 'a' } },
            { type: 'text', text: ' Again.' },
            { type: 'citation', attrs: { citationId: 'b' } },
          ],
        },
      ],
    };
    expect(
      proseMirrorToMarkdown(doc, { footnote: (id) => (id === 'a' ? 'John 3:16 (BSB).' : null) }),
    ).toBe('Grace.[^1] Again.\n\n[^1]: John 3:16 (BSB).\n');
  });
});
