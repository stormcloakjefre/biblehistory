/**
 * Bringing your own writing in (milestone 1.5c): sermons, notes and series
 * written elsewhere, as Word (.docx), Markdown, plain text or HTML files.
 *
 * Everything happens on this device. A file becomes ordinary HTML, then the
 * editor's own document structure (so only what the editor supports is kept:
 * headings, paragraphs, lists, quotations, bold, italic, links), and is
 * written into a new document's body like typing would be. It then syncs
 * like any other document. The original file is not kept.
 */
import { proseMirrorText } from '@rlw/core';
import { generateJSON, getSchema, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { prosemirrorJSONToYXmlFragment } from '@tiptap/y-tiptap';
import type { DocumentKind, Status, Store } from '../local/store.ts';
import { AiTextMark } from './aiMark.ts';
import { BlockIds } from './blockIds.ts';
import { CitationNode } from './citationNode.ts';
import { DocLinkNode } from './docLinks.ts';

/** The editor's content rules, without the parts that need a live editor. */
const EXTENSIONS = [
  StarterKit.configure({ undoRedo: false }),
  BlockIds,
  CitationNode,
  DocLinkNode,
  AiTextMark,
];
const schema = getSchema(EXTENSIONS);

export const IMPORT_ACCEPT = '.docx,.doc,.md,.markdown,.txt,.text,.html,.htm';
export const IMPORT_FORMATS = 'Word (.docx), Markdown, plain text or HTML';

export class ImportError extends Error {}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Plain text: a blank line starts a new paragraph; a single line break stays. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${block.split('\n').map(escapeHtml).join('<br>')}</p>`)
    .join('\n');
}

async function fileToHtml(file: File): Promise<string> {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'docx') {
    const mammoth = await import('mammoth');
    try {
      const result = await mammoth.convertToHtml(
        { arrayBuffer: await file.arrayBuffer() },
        // Word's own heading and quotation styles become the editor's.
        {
          styleMap: [
            "p[style-name='Title'] => h1:fresh",
            "p[style-name='Subtitle'] => h2:fresh",
            "p[style-name='Quote'] => blockquote > p:fresh",
            "p[style-name='Intense Quote'] => blockquote > p:fresh",
          ],
        },
      );
      return result.value;
    } catch {
      throw new ImportError('This Word file could not be read. Is it a .docx (not an older .doc)?');
    }
  }
  if (ext === 'doc')
    throw new ImportError(
      'Older Word files (.doc) cannot be read: save it as .docx in Word first.',
    );
  const text = await file.text();
  if (ext === 'md' || ext === 'markdown') {
    const { marked } = await import('marked');
    return marked.parse(text, { async: false, gfm: true });
  }
  if (ext === 'html' || ext === 'htm') return text;
  if (ext === 'txt' || ext === 'text' || file.type.startsWith('text/')) return textToHtml(text);
  throw new ImportError(`Not a file that can be imported. Use ${IMPORT_FORMATS}.`);
}

/** The title: the document's first top heading if it opens with one, else the file name. */
function splitTitle(doc: JSONContent, fileName: string): { title: string; doc: JSONContent } {
  const blocks = doc.content ?? [];
  const first = blocks[0];
  if (first?.type === 'heading' && first.attrs?.level === 1) {
    const title = (first.content ?? [])
      .map((n) => n.text ?? '')
      .join('')
      .trim();
    if (title) return { title, doc: { ...doc, content: blocks.slice(1) } };
  }
  return {
    title: fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_]+/g, ' ')
      .trim(),
    doc,
  };
}

/** Give every block its id now, so links to it work before it is first opened. */
function withBlockIds(node: JSONContent): JSONContent {
  const types = ['paragraph', 'heading', 'blockquote', 'listItem', 'codeBlock'];
  const attrs = types.includes(node.type ?? '')
    ? { ...node.attrs, blockId: crypto.randomUUID().slice(0, 8) }
    : node.attrs;
  return {
    ...node,
    ...(attrs ? { attrs } : {}),
    ...(node.content ? { content: node.content.map(withBlockIds) } : {}),
  };
}

export interface ParsedFile {
  title: string;
  content: JSONContent;
  words: number;
}

/** Read one file into the editor's structure (nothing is saved yet). */
export async function parseFile(file: File): Promise<ParsedFile> {
  const html = await fileToHtml(file);
  // Scripts, styles and images are dropped: only text and its structure come in.
  const clean = new DOMParser().parseFromString(html, 'text/html');
  for (const el of clean.querySelectorAll('script, style, img, iframe, object')) el.remove();
  const json = generateJSON(clean.body.innerHTML, EXTENSIONS);
  const { title, doc } = splitTitle(json, file.name);
  const content = withBlockIds(doc);
  const words = proseMirrorText(content as Parameters<typeof proseMirrorText>[0])
    .split(/\s+/)
    .filter(Boolean).length;
  if (!content.content || content.content.length === 0)
    throw new ImportError('This file has no text to import.');
  return { title: title.slice(0, 500), content, words };
}

/** Save a parsed file as a new document of this kind; returns its id. */
export async function saveImported(
  store: Store,
  parsed: ParsedFile,
  kind: DocumentKind,
  status: Status,
): Promise<string> {
  const id = await store.createDocument(kind);
  await store.updateMeta(id, { title: parsed.title, status });
  const body = await store.openBody(id);
  try {
    prosemirrorJSONToYXmlFragment(schema, parsed.content, body.getXmlFragment('default'));
  } finally {
    await store.closeBody(id);
  }
  return id;
}
