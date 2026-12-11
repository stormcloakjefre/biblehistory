/**
 * Project Gutenberg HTML importer (the "-images.html" edition of a book).
 *
 *   - The Gutenberg header and licence footer are not part of the reading
 *     text; the licence travels with the edition as its terms snapshot.
 *   - Chapters start at the book's chapter headings (the shallowest heading
 *     level used three or more times, else twice; the next repeated level
 *     down becomes subsections).
 *   - A table row of plain cells is one passage, its cells separated by " · ".
 *   - Printed page numbers (<span class="pagenum">) become page breaks.
 *   - Footnote anchors become note points holding the footnote's text, and
 *     the footnote blocks themselves are not repeated as paragraphs (also
 *     where a TEI-made book lists its notes at the end).
 */
import { type DefaultTreeAdapterMap, parse } from 'parse5';
import type { ImportedEdition, ImportedPassage, Span } from './model.ts';
import { TextBuilder } from './text-builder.ts';

type Node = DefaultTreeAdapterMap['childNode'];
type Element = DefaultTreeAdapterMap['element'];

const isEl = (n: Node): n is Element => 'tagName' in n;
const attr = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value;
const classes = (el: Element) => (attr(el, 'class') ?? '').split(/\s+/).filter(Boolean);
const hasClass = (el: Element, c: string) => classes(el).includes(c);

const HEADING = /^h([1-6])$/;
const BLOCK = new Set(['p', 'li', 'pre', 'dt', 'dd', 'td', 'th', 'caption']);
const CONTAINER = new Set([
  'div',
  'section',
  'article',
  'blockquote',
  'ul',
  'ol',
  'dl',
  'table',
  'tbody',
  'thead',
  'tr',
  'body',
  'main',
  'figure',
  'center',
]);
const SKIP = new Set(['script', 'style', 'img', 'hr', 'head', 'svg']);
const INLINE_SPANS: Record<string, string> = {
  i: 'italic',
  em: 'italic',
  cite: 'italic',
  b: 'bold',
  strong: 'bold',
  sup: 'superscript',
  sub: 'subscript',
  u: 'underline',
};

function textOf(n: Node): string {
  if (n.nodeName === '#text') return (n as DefaultTreeAdapterMap['textNode']).value;
  if (!isEl(n) || SKIP.has(n.tagName)) return '';
  return n.childNodes.map(textOf).join(n.tagName === 'p' || n.tagName === 'br' ? ' ' : '');
}

function* walk(n: Node | DefaultTreeAdapterMap['document']): Generator<Element> {
  for (const c of 'childNodes' in n ? n.childNodes : []) {
    if (isEl(c)) {
      yield c;
      yield* walk(c);
    }
  }
}

const isBoilerplate = (el: Element) =>
  hasClass(el, 'pg-boilerplate') ||
  attr(el, 'id') === 'pg-header' ||
  attr(el, 'id') === 'pg-footer';
const isFootnote = (el: Element) => hasClass(el, 'footnote') || hasClass(el, 'footnotes');
const isPageNum = (el: Element) => hasClass(el, 'pagenum') || hasClass(el, 'pageno');

export function parseGutenbergHtml(html: string): ImportedEdition & { title: string | null } {
  const doc = parse(html);
  const all = [...walk(doc)];
  const body = all.find((e) => e.tagName === 'body');
  if (!body) throw new Error('not an HTML document');
  const title =
    all
      .find((e) => attr(e, 'id') === 'pg-title-no-subtitle')
      ?.childNodes.map(textOf)
      .join('')
      .trim() ?? null;

  // Footnote bodies, by the id their anchors point at.
  const footnotes = new Map<string, string>();
  const footnoteEls = new Set<Element>();
  for (const el of all) {
    if (!isFootnote(el) || isBoilerplate(el)) continue;
    footnoteEls.add(el);
    const ids = [
      attr(el, 'id'),
      ...[...walk(el)].map((a) => attr(a, 'id') ?? attr(a, 'name')),
    ].filter(Boolean) as string[];
    const label = [...walk(el)].find((a) => a.tagName === 'a' && hasClass(a, 'label'));
    let body = textOf(el).replace(/\s+/g, ' ').trim();
    if (label) body = body.replace(textOf(label).trim(), '').trim();
    for (const id of ids) footnotes.set(id, body);
  }
  // Books made from TEI put their notes at the end as a list: a label (the
  // anchor's target) and then the note. The notes and their heading are kept
  // out of the reading text.
  for (const el of all) {
    if (el.tagName !== 'dl' || !hasClass(el, 'tei-list-footnotes')) continue;
    footnoteEls.add(el);
    const holder = el.parentNode as Element | null;
    if (holder && 'tagName' in holder && attr(holder, 'id') === 'footnotes')
      footnoteEls.add(holder);
    let ids: string[] = [];
    for (const c of el.childNodes) {
      if (!isEl(c)) continue;
      if (c.tagName === 'dt')
        ids = [c, ...walk(c)]
          .map((a) => attr(a, 'id') ?? attr(a, 'name'))
          .filter(Boolean) as string[];
      else if (c.tagName === 'dd') {
        const body = textOf(c).replace(/\s+/g, ' ').trim();
        for (const id of ids) footnotes.set(id, body);
        ids = [];
      }
    }
  }

  // Heading levels in use, outside the Gutenberg header and footer.
  const levels = new Map<number, number>();
  for (const el of all) {
    const m = HEADING.exec(el.tagName);
    if (m && ![...ancestors(el)].some(isBoilerplate))
      levels.set(Number(m[1]), (levels.get(Number(m[1])) ?? 0) + 1);
  }
  // A title page often repeats its level twice (book title, author), so a
  // level used three or more times wins over one used only twice.
  const used = (min: number) =>
    [...levels]
      .filter(([, n]) => n >= min)
      .map(([l]) => l)
      .sort();
  const chapterLevel = used(3)[0] ?? used(2)[0] ?? 2;
  const subLevel = used(2).find((l) => l > chapterLevel) ?? null;

  const out: ImportedEdition & { title: string | null } = {
    sections: [
      {
        key: 'front',
        parentKey: null,
        kind: 'front',
        label: null,
        title: 'Front matter',
        canonRef: null,
      },
    ],
    passages: [],
    pages: [],
    warnings: [],
    title,
  };
  let chapter = 'front';
  let section = 'front';
  let count = 0;
  let page: number | null = null;
  const keys = new Set<string>();

  const newPage = (el: Element) => {
    const label = textOf(el)
      .replace(/[[\]{}]|\bp(?:g|age)?\.?\s*/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    out.pages.push(label || String(out.pages.length + 1));
    page = out.pages.length - 1;
  };

  const passageFrom = (children: Node[], kind: ImportedPassage['kind'], id?: string) => {
    const b = new TextBuilder();
    const breaks: { offset: number; page_index: number }[] = [];
    const startPage = page;
    const visit = (node: Node) => {
      if (node.nodeName === '#text') {
        b.append((node as DefaultTreeAdapterMap['textNode']).value);
        return;
      }
      if (!isEl(node) || SKIP.has(node.tagName)) return;
      if (isPageNum(node)) {
        newPage(node);
        breaks.push({ offset: b.length, page_index: page as number });
        return;
      }
      if (node.tagName === 'br') {
        b.point('break', { style: 'line' });
        b.append(' ');
        return;
      }
      if (
        node.tagName === 'a' &&
        (hasClass(node, 'fnanchor') || /^#.*(foot|fn|note)/i.test(attr(node, 'href') ?? ''))
      ) {
        const target = (attr(node, 'href') ?? '').replace(/^#/, '');
        const text = footnotes.get(target);
        if (text) {
          b.point('note', {
            kind: 'footnote',
            text,
            mark: textOf(node).replace(/[[\]]/g, '').trim(),
          });
          return;
        }
      }
      const type =
        INLINE_SPANS[node.tagName] ??
        (hasClass(node, 'smcap') || hasClass(node, 'sc') ? 'small_caps' : undefined);
      if (type) b.open(type);
      for (const c of node.childNodes) visit(c);
      if (type) b.close(type);
    };
    for (const c of children) visit(c);
    const { text, markup } = b.finish();
    if (text === '') return;
    let pageStart = startPage;
    if (breaks[0]?.offset === 0) {
      pageStart = breaks[0].page_index;
      breaks.shift();
    }
    let key = id && !keys.has(id) ? id : `${section}.p${++count}`;
    while (keys.has(key)) key += "'";
    keys.add(key);
    out.passages.push({
      key,
      sectionKey: section,
      kind,
      text,
      markup: markup as Span[],
      canonRef: null,
      canon: null,
      pageStart,
      pageEnd: page,
      pageBreaks: breaks,
    });
  };

  const startSection = (el: Element, level: number) => {
    const heading = textOf(el).replace(/\s+/g, ' ').trim();
    const key = `s${out.sections.length}`;
    const sub = level !== chapterLevel;
    out.sections.push({
      key,
      parentKey: sub ? (chapter === 'front' ? null : chapter) : null,
      kind: sub ? 'subsection' : 'chapter-like',
      label: null,
      title: heading.slice(0, 200) || null,
      canonRef: null,
    });
    if (!sub) chapter = key;
    section = key;
  };

  const hasBlocks = (el: Element): boolean =>
    el.childNodes.some(
      (c) =>
        isEl(c) &&
        (BLOCK.has(c.tagName) ||
          HEADING.test(c.tagName) ||
          CONTAINER.has(c.tagName) ||
          hasBlocks(c)),
    );

  const visitContainer = (el: Element) => {
    let loose: Node[] = [];
    const flush = () => {
      if (loose.some((c) => textOf(c).trim())) passageFrom(loose, 'paragraph');
      loose = [];
    };
    for (const c of el.childNodes) {
      if (!isEl(c)) {
        loose.push(c);
        continue;
      }
      if (SKIP.has(c.tagName) || isBoilerplate(c) || footnoteEls.has(c)) continue;
      if (isPageNum(c) && loose.length === 0) {
        newPage(c);
        continue;
      }
      const h = HEADING.exec(c.tagName);
      if (h) {
        flush();
        const level = Number(h[1]);
        if (level === chapterLevel || (subLevel !== null && level === subLevel))
          startSection(c, level);
        passageFrom(c.childNodes, 'heading', attr(c, 'id'));
        continue;
      }
      // A table row of plain cells is one passage, its cells side by side: an
      // index entry or a row of figures, not a passage for every cell.
      if (c.tagName === 'tr') {
        const cells = c.childNodes.filter(
          (x): x is Element => isEl(x) && (x.tagName === 'td' || x.tagName === 'th'),
        );
        if (cells.length > 0 && cells.every((x) => !hasBlocks(x))) {
          flush();
          const filled = cells.filter((x) => textOf(x).trim());
          if (filled.length > 0)
            passageFrom(
              filled.flatMap((x, i) => (i === 0 ? x.childNodes : [cellGap(), ...x.childNodes])),
              'paragraph',
              attr(c, 'id'),
            );
          continue;
        }
      }
      if (BLOCK.has(c.tagName) && !hasBlocks(c)) {
        flush();
        passageFrom(c.childNodes, c.tagName === 'pre' ? 'block' : 'paragraph', attr(c, 'id'));
        continue;
      }
      if (CONTAINER.has(c.tagName) || hasBlocks(c)) {
        flush();
        // A leaf div of inline content (a verse line, a centred line) is a paragraph.
        if (!hasBlocks(c))
          passageFrom(
            c.childNodes,
            hasClass(c, 'verse') || hasClass(c, 'line') ? 'line' : 'paragraph',
            attr(c, 'id'),
          );
        else visitContainer(c);
        continue;
      }
      loose.push(c);
    }
    flush();
  };
  visitContainer(body);

  // Drop sections that ended up empty (e.g. a heading-only front matter).
  const used2 = new Set(out.passages.map((p) => p.sectionKey));
  const parents = new Set(out.sections.map((s) => s.parentKey));
  out.sections = out.sections.filter((s) => used2.has(s.key) || parents.has(s.key));
  if (out.passages.length === 0) out.warnings.push('no text found');
  return out;
}

/** What stands between two cells of a table row once it is one line of text. */
const cellGap = (): Node =>
  ({ nodeName: '#text', value: ' · ', parentNode: null }) as unknown as Node;

function* ancestors(el: Element): Generator<Element> {
  for (let p = el.parentNode; p && 'tagName' in p; p = p.parentNode) yield p as Element;
}
