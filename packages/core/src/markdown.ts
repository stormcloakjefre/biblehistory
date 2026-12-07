/**
 * ProseMirror JSON (the editor's document) as Markdown, for export (1.6).
 * Covers what the editor makes: headings, paragraphs, bullet and numbered
 * lists, quotations, code, rules and line breaks, with bold, italic, strike,
 * code and links. Anything else keeps its text.
 */
import type { PMNode } from './ydoc.ts';

/** Characters that would otherwise start Markdown formatting. */
const escapeText = (s: string) => s.replace(/([\\`*_[\]<>])/g, '\\$1');
/** A line that would read as a heading, list, quotation or rule is escaped at its start. */
const escapeLineStart = (s: string) =>
  s
    .replace(/^(\s*)(\d+)([.)]\s)/, '$1$2\\$3')
    .replace(/^(\s*)(#{1,6}\s|[-+]\s|>|={3,}|-{3,})/, '$1\\$2');

function inline(nodes: PMNode[] = []): string {
  let out = '';
  for (const n of nodes) {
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

export function proseMirrorToMarkdown(doc: PMNode): string {
  const md = block(doc).trim();
  return md ? `${md}\n` : '';
}
