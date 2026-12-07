/**
 * ProseMirror JSON (the editor's document) as Markdown, for export (1.6).
 * Covers what the editor makes: headings, paragraphs, bullet and numbered
 * lists, quotations, code, rules and line breaks, with bold, italic, strike,
 * code and links. Citations become Pandoc footnotes ([^1]) when a formatter
 * is given (2.1); links to other documents become Markdown links (2.4). Anything else keeps its text.
 */
import type { PMNode } from './ydoc.ts';

/** Characters that would otherwise start Markdown formatting. */
const escapeText = (s: string) => s.replace(/([\\`*_[\]<>])/g, '\\$1');
/** A line that would read as a heading, list, quotation or rule is escaped at its start. */
const escapeLineStart = (s: string) =>
  s
    .replace(/^(\s*)(\d+)([.)]\s)/, '$1$2\\$3')
    .replace(/^(\s*)(#{1,6}\s|[-+]\s|>|={3,}|-{3,})/, '$1\\$2');

export interface MarkdownOptions {
  /** The footnote text (Markdown) of a citation, by its id; null leaves it out. */
  footnote?: (citationId: string) => string | null;
  /**
   * Where a link to another document goes (a relative path, "#…"), by its id
   * and block id; null writes the link's text alone (2.4).
   */
  docHref?: (documentId: string, blockId: string) => string | null;
  /** The current title of a linked document (else the link's stored label). */
  docTitle?: (documentId: string) => string | null;
}

/** State of one conversion (it runs synchronously, start to end). */
let opts: MarkdownOptions = {};
let notes: string[] = [];

function inline(nodes: PMNode[] = []): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'citation') {
      const id = n.attrs?.citationId;
      const text = typeof id === 'string' && opts.footnote ? opts.footnote(id) : null;
      if (text) {
        notes.push(text);
        out += `[^${notes.length}]`;
      }
      continue;
    }
    if (n.type === 'docLink') {
      const id = typeof n.attrs?.documentId === 'string' ? n.attrs.documentId : '';
      const block = typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : '';
      const label =
        (id && opts.docTitle?.(id)) ||
        (typeof n.attrs?.label === 'string' && n.attrs.label) ||
        'Untitled';
      const heading = typeof n.attrs?.heading === 'string' ? n.attrs.heading : '';
      const text = heading ? `${label} › ${heading}` : label;
      const href = id && opts.docHref ? opts.docHref(id, block) : null;
      out += href
        ? `[${escapeText(text)}](${href.replace(/[()\s]/g, encodeURIComponent)})`
        : escapeText(text);
      continue;
    }
    if (n.type === 'hardBreak') {
      out += '  \n';
      continue;
    }
    if (n.type !== 'text') {
      out += inline(n.content);
      continue;
    }
    const marks = new Set((n.marks ?? []).map((m) => m.type));
    const code = marks.has('code');
    let t = code ? `\`${(n.text ?? '').replace(/`/g, '​`')}\`` : escapeText(n.text ?? '');
    // Emphasis cannot start or end with a space in Markdown: keep spaces outside.
    const lead = code ? '' : (/^\s*/.exec(t)?.[0] ?? '');
    const trail = code ? '' : (/\s*$/.exec(t)?.[0] ?? '');
    let core = code ? t : t.slice(lead.length, t.length - trail.length);
    if (core) {
      if (marks.has('strike')) core = `~~${core}~~`;
      if (marks.has('italic')) core = `*${core}*`;
      if (marks.has('bold')) core = `**${core}**`;
      const link = n.marks?.find((m) => m.type === 'link');
      const href = link?.attrs?.href;
      if (typeof href === 'string' && /^(https?:|mailto:|#)/i.test(href))
        core = `[${core}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
    }
    t = lead + core + trail;
    out += t;
  }
  return out;
}

function block(n: PMNode): string {
  switch (n.type) {
    case 'doc':
      return blocks(n.content);
    case 'paragraph':
      return escapeLineStart(inline(n.content));
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 2)));
      return `${'#'.repeat(level)} ${inline(n.content).replace(/\s*\n\s*/g, ' ')}`;
    }
    case 'blockquote':
      return blocks(n.content)
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
    case 'bulletList':
    case 'orderedList': {
      const start = Number(n.attrs?.start ?? 1);
      return (n.content ?? [])
        .map((item, i) => {
          const marker = n.type === 'orderedList' ? `${start + i}. ` : '- ';
          const body = blocks(item.content, '\n');
          const pad = ' '.repeat(marker.length);
          return body
            .split('\n')
            .map((l, j) => (j === 0 ? marker + l : l ? pad + l : ''))
            .join('\n');
        })
        .join('\n');
    }
    case 'codeBlock': {
      const text = (n.content ?? []).map((c) => c.text ?? '').join('');
      const fence = text.includes('```') ? '~~~~' : '```';
      return `${fence}${String(n.attrs?.language ?? '')}\n${text}\n${fence}`;
    }
    case 'horizontalRule':
      return '---';
    default:
      return n.content ? blocks(n.content) : inline([n]);
  }
}

function blocks(nodes: PMNode[] = [], sep = '\n\n'): string {
  return nodes
    .map((n) => block(n))
    .filter((s) => s !== '')
    .join(sep);
}

export function proseMirrorToMarkdown(doc: PMNode, options: MarkdownOptions = {}): string {
  opts = options;
  notes = [];
  try {
    let md = block(doc).trim();
    if (notes.length)
      md += `\n\n${notes.map((t, i) => `[^${i + 1}]: ${t.replace(/\s*\n\s*/g, ' ')}`).join('\n')}`;
    return md ? `${md}\n` : '';
  } finally {
    opts = {};
    notes = [];
  }
}
