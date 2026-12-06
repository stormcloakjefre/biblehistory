/**
 * ThML (Theological Markup Language) importer for CCEL volumes. One passage
 * per paragraph, sections from the div1…div6 tree, printed page numbers from
 * <pb n="…"/> milestones (so citations can give the page of the 1880s print),
 * and Scripture references kept as spans with their OSIS reference.
 */
import { SaxesParser } from 'saxes';
import type { ImportedEdition, ImportedPassage, Span } from './model.ts';
import { TextBuilder } from './text-builder.ts';

interface El {
  name: string;
  attrs: Record<string, string>;
  children: Node[];
}
type Node = El | string;

function parseXml(xml: string): El {
  const parser = new SaxesParser({ xmlns: false });
  const root: El = { name: '#root', attrs: {}, children: [] };
  const stack: El[] = [root];
  parser.on('opentag', (tag) => {
    const el: El = {
      name: tag.name,
      attrs: tag.attributes as Record<string, string>,
      children: [],
    };
    stack.at(-1)?.children.push(el);
    stack.push(el);
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  parser.on('text', (t) => stack.at(-1)?.children.push(t));
  parser.on('cdata', (t) => stack.at(-1)?.children.push(t));
  parser.write(xml).close();
  return root;
}

const find = (el: El, name: string): El | undefined => {
  for (const c of el.children) {
    if (typeof c === 'string') continue;
    if (c.name === name) return c;
    const hit = find(c, name);
    if (hit) return hit;
  }
  return undefined;
};

// Numbered divisions are sections; a plain <div> is only a wrapper.
const DIV = /^div[1-6]$/;
const HEADING = /^h[1-6]$/;
const BLOCK = new Set(['p', 'li', 'pre', 'verse', 'l', 'tr']);
const SKIP = new Set(['style', 'insertIndex', 'scripCom', 'index', 'script', 'deleted', 'img']);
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

/** Plain text of an element, for note bodies and titles. */
function textOf(n: Node): string {
  if (typeof n === 'string') return n;
  if (SKIP.has(n.name)) return '';
  return n.children.map(textOf).join(n.name === 'p' || n.name === 'br' ? ' ' : '');
}

export function parseThml(xml: string): ImportedEdition & { title: string | null } {
  const doc = parseXml(xml);
  const body = find(doc, 'ThML.body');
  if (!body) throw new Error('not a ThML document: no <ThML.body>');
  const titleEl = find(doc, 'DC.Title');

  const out: ImportedEdition & { title: string | null } = {
    sections: [],
    passages: [],
    pages: [],
    warnings: [],
    title: titleEl ? textOf(titleEl).replace(/\s+/g, ' ').trim() : null,
  };
  const keys = new Set<string>();
  let page: number | null = null; // index into out.pages of the current printed page

  const newPage = (el: El) => {
    out.pages.push(el.attrs.n ?? String(out.pages.length + 1));
    page = out.pages.length - 1;
  };

  const uniqueKey = (wanted: string | undefined, sectionKey: string, n: number) => {
    let key = wanted && !keys.has(wanted) ? wanted : `${sectionKey}.p${n}`;
    while (keys.has(key)) key += "'";
    keys.add(key);
    return key;
  };

  const passageFrom = (el: El, sectionKey: string, kind: ImportedPassage['kind'], n: number) => {
    const b = new TextBuilder();
    const breaks: { offset: number; page_index: number }[] = [];
    const startPage = page;
    const walk = (node: Node) => {
      if (typeof node === 'string') {
        b.append(node);
        return;
      }
      if (SKIP.has(node.name)) return;
      if (node.name === 'pb') {
        newPage(node);
        breaks.push({ offset: b.length, page_index: page as number });
        return;
      }
      if (node.name === 'note') {
        const body = textOf(node).replace(/\s+/g, ' ').trim();
        if (body)
          b.point('note', {
            kind: 'footnote',
            text: body,
            ...(node.attrs.n ? { mark: node.attrs.n } : {}),
          });
        return;
      }
      if (node.name === 'br') {
        b.point('break', { style: 'line' });
        b.append(' ');
        return;
      }
      let type = INLINE_SPANS[node.name];
      let attrs: Span['attrs'];
      if (node.name === 'scripRef') {
        type = 'scripture';
        attrs = {};
        const osis = node.attrs.osisRef?.replace(/Bible:/g, '').trim();
        if (osis) attrs.osis = osis;
        if (node.attrs.passage) attrs.ref = node.attrs.passage;
      } else if (node.name === 'foreign') {
        type = 'foreign';
        attrs = node.attrs.lang ? { lang: node.attrs.lang } : undefined;
      }
      if (type) b.open(type, attrs);
      for (const c of node.children) walk(c);
      if (type) b.close(type);
      if (node.name === 'td' || node.name === 'th') b.append(' ');
    };
    for (const c of el.children) walk(c);
    const { text, markup } = b.finish();
    if (text === '' && !markup.some((s) => s.type === 'note')) return; // empty paragraph
    // A paragraph that starts with a page break begins on that page.
    let pageStart = startPage;
    if (breaks[0]?.offset === 0) {
      pageStart = breaks[0].page_index;
      breaks.shift();
    }
    out.passages.push({
      key: uniqueKey(el.attrs.id, sectionKey, n),
      sectionKey,
      kind,
      text,
      markup,
      canonRef: null,
      canon: null,
      pageStart,
      pageEnd: page,
      pageBreaks: breaks,
    });
  };

  /** Does this element hold paragraphs, headings or divisions (rather than being inline)? */
  const hasBlocks = (el: El): boolean =>
    el.children.some(
      (c) =>
        typeof c !== 'string' &&
        (DIV.test(c.name) ||
          HEADING.test(c.name) ||
          BLOCK.has(c.name) ||
          c.name === 'div' ||
          hasBlocks(c)),
    );

  const walkContainer = (el: El, sectionKey: string, parentKey: string | null) => {
    let n = 0;
    // Text and inline elements standing outside any paragraph (a chapter's
    // summary in <argument>, loose text in a wrapper) become a paragraph of
    // their own rather than being dropped.
    let loose: Node[] = [];
    const flush = () => {
      if (loose.some((c) => typeof c !== 'string' || c.trim())) {
        passageFrom({ name: 'p', attrs: {}, children: loose }, sectionKey, 'paragraph', ++n);
      }
      loose = [];
    };
    for (const child of el.children) {
      if (typeof child === 'string') {
        loose.push(child);
        continue;
      }
      if (SKIP.has(child.name)) continue;
      if (child.name === 'pb' && loose.length === 0) {
        newPage(child);
        continue;
      }
      const block =
        DIV.test(child.name) ||
        HEADING.test(child.name) ||
        BLOCK.has(child.name) ||
        hasBlocks(child);
      if (!block) {
        loose.push(child);
        continue;
      }
      flush();
      if (DIV.test(child.name)) {
        const key =
          child.attrs.id && !keys.has(child.attrs.id)
            ? child.attrs.id
            : `${sectionKey}.d${out.sections.length}`;
        keys.add(key);
        out.sections.push({
          key,
          parentKey: sectionKey === '#body' ? null : sectionKey,
          kind: (child.attrs.type ?? 'part').toLowerCase(),
          label: child.attrs.shorttitle?.trim() || child.attrs.n?.trim() || null,
          title: child.attrs.title?.trim() || null,
          canonRef: null,
        });
        walkContainer(child, key, sectionKey);
        continue;
      }
      if (HEADING.test(child.name)) {
        passageFrom(child, sectionKey, 'heading', ++n);
        continue;
      }
      if (BLOCK.has(child.name)) {
        passageFrom(child, sectionKey, child.name === 'l' ? 'line' : 'paragraph', ++n);
        continue;
      }
      // Containers (lists, tables, quotations, plain divs): look inside for paragraphs.
      walkContainer(child, sectionKey, parentKey);
    }
    flush();
  };

  // Passages directly in the body, outside any division, go in a front-matter section.
  out.sections.push({
    key: '#body',
    parentKey: null,
    kind: 'front',
    label: null,
    title: null,
    canonRef: null,
  });
  walkContainer(body, '#body', null);
  if (!out.passages.some((p) => p.sectionKey === '#body')) {
    out.sections = out.sections.filter((s) => s.key !== '#body');
  }
  return out;
}
