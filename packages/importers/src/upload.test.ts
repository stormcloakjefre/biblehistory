import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { makePdf } from './test-pdf.ts';
import { parseUpload, sniffFormat, UploadError } from './upload.ts';

describe('personal uploads', () => {
  it('knows a file by its first bytes and name', () => {
    expect(sniffFormat(new TextEncoder().encode('%PDF-1.7 ...'), 'x.bin')).toBe('pdf_text');
    expect(sniffFormat(strToU8('hello'), 'notes.txt')).toBe('text');
    expect(sniffFormat(strToU8('<p>x</p>'), 'a.HTML')).toBe('html');
    expect(sniffFormat(zipSync({ mimetype: strToU8('application/epub+zip') }), 'b.epub')).toBe(
      'epub',
    );
    expect(sniffFormat(zipSync({ 'word/document.xml': strToU8('<x/>') }), 'c.docx')).toBeNull();
    expect(sniffFormat(strToU8('MZ'), 'd.exe')).toBeNull();
  });

  it('reads plain text into paragraphs', async () => {
    const r = await parseUpload(strToU8('First para\nstill first.\n\nSecond para.'), 'text');
    expect(r.passages.map((p) => p.text)).toEqual(['First para still first.', 'Second para.']);
    expect(r.sections).toHaveLength(1);
  });

  it('reads an EPUB in spine order, with its title and author', async () => {
    const epub = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8(
        '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
      ),
      'OEBPS/content.opf': strToU8(`<package><metadata>
          <dc:title>On the Incarnation</dc:title><dc:creator>Athanasius</dc:creator></metadata>
        <manifest><item id="c2" href="text/ch2.xhtml"/><item id="c1" href="text/ch1.xhtml"/></manifest>
        <spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`),
      'OEBPS/text/ch1.xhtml': strToU8(
        '<html><body><h2>Chapter 1</h2><p>In our former book.</p></body></html>',
      ),
      'OEBPS/text/ch2.xhtml': strToU8(
        '<html><body><h2>Chapter 2</h2><p>We were made <i>out of nothing</i>.</p></body></html>',
      ),
    });
    const r = await parseUpload(epub, 'epub');
    expect(r.title).toBe('On the Incarnation');
    expect(r.author).toBe('Athanasius');
    expect(r.sections.map((s) => s.title)).toEqual(['Chapter 1', 'Chapter 2']);
    const p = r.passages.find((x) => x.text.startsWith('We were'));
    expect(p?.markup).toContainEqual({ start: 13, end: 27, type: 'italic' });
  });

  it('refuses an EPUB with DRM', async () => {
    const epub = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/encryption.xml': strToU8(
        '<encryption><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></encryption>',
      ),
    });
    await expect(parseUpload(epub, 'epub')).rejects.toThrow(/DRM/);
  });

  it('rebuilds paragraphs from a PDF text layer, without running headers or page numbers', async () => {
    const page = (n: number, body: { text: string; y: number; size?: number; x?: number }[]) => ({
      lines: [
        { text: 'THE CONFESSIONS', y: 40, size: 9 },
        ...body,
        { text: String(n), y: 760, size: 9 },
      ],
    });
    const pdf = makePdf([
      page(1, [
        { text: 'Book One', y: 100, size: 18 },
        { text: 'Great art thou, O Lord, and greatly to be praised; great is', y: 140 },
        { text: 'thy power, and of thy wisdom there is no end. And man, being a', y: 154 },
        { text: 'part of thy creation, desires to praise thee.', y: 168 },
        { text: 'Thou movest us to delight in praising thee; for thou hast for-', y: 196 },
        { text: 'med us for thyself, and our hearts are restless', y: 210 },
      ]),
      page(2, [
        { text: 'till they rest in thee.', y: 100 },
        { text: 'Grant me, Lord, to know and understand which is first, to', y: 128 },
        { text: 'call on thee or to praise thee.', y: 142 },
      ]),
      page(3, [{ text: 'A third page of text, ending here.', y: 100 }]),
    ]);
    expect(sniffFormat(pdf, 'conf.pdf')).toBe('pdf_text');
    const r = await parseUpload(pdf, 'pdf_text');
    expect(r.pages).toEqual(['1', '2', '3']);
    const texts = r.passages.map((p) => p.text);
    expect(texts[0]).toBe('Book One');
    expect(r.passages[0]?.kind).toBe('heading');
    expect(texts[1]).toBe(
      'Great art thou, O Lord, and greatly to be praised; great is thy power, and of thy wisdom there is no end. And man, being a part of thy creation, desires to praise thee.',
    );
    // A hyphenated word rejoined, and a paragraph running onto the next page.
    const across = r.passages[2];
    expect(across?.text).toBe(
      'Thou movest us to delight in praising thee; for thou hast formed us for thyself, and our hearts are restless till they rest in thee.',
    );
    expect(across?.pageStart).toBe(0);
    expect(across?.pageEnd).toBe(1);
    expect(across?.pageBreaks).toEqual([
      {
        offset:
          'Thou movest us to delight in praising thee; for thou hast formed us for thyself, and our hearts are restless '
            .length,
        page_index: 1,
      },
    ]);
    expect(texts.some((t) => /CONFESSIONS|^\d+$/.test(t))).toBe(false);

    // Where each line sits (3.1): one box per line, offsets into the passage text.
    expect(r.pageSizes).toEqual([
      [612, 792],
      [612, 792],
      [612, 792],
    ]);
    const boxes = across?.geometry ?? [];
    expect(boxes.map((b) => [b.page_index, b.start, b.end])).toEqual([
      [0, 0, 61],
      [0, 61, 108],
      [1, 109, 132],
    ]);
    // The hyphen is gone from the text, so the first line's range ends before "med".
    const text = across?.text ?? '';
    expect(text.slice(0, 61)).toBe('Thou movest us to delight in praising thee; for thou hast for');
    expect(text.slice(109, 132)).toBe('till they rest in thee.');
    const [x, y, , h] = boxes[0]?.bbox ?? [];
    expect(x).toBe(72);
    // Baseline at 196 from the top, 11-point type: the box covers it.
    expect(y).toBeLessThan(196);
    expect((y as number) + (h as number)).toBeGreaterThan(196);
  });

  it('refuses a PDF with no text layer', async () => {
    const pdf = makePdf([{ lines: [] }, { lines: [] }]);
    await expect(parseUpload(pdf, 'pdf_text')).rejects.toBeInstanceOf(UploadError);
  });
});
