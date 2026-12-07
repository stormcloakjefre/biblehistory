import * as Y from 'yjs';

/** The Y.XmlFragment field the editor (Tiptap's Collaboration extension) binds to. */
export const BODY_FIELD = 'default';

export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

/**
 * The ProseMirror JSON of a Yjs document body, following y-prosemirror's
 * encoding (elements are nodes, text deltas carry marks as attributes), so the
 * server can derive `content` without loading an editor schema.
 */
export function ydocToProseMirror(doc: Y.Doc, field = BODY_FIELD): PMNode {
  return { type: 'doc', content: childrenOf(doc.getXmlFragment(field)) };
}

function childrenOf(parent: Y.XmlFragment | Y.XmlElement): PMNode[] {
  const out: PMNode[] = [];
  for (const child of parent.toArray()) {
    if (child instanceof Y.XmlElement) {
      const node: PMNode = { type: child.nodeName };
      const attrs = child.getAttributes();
      if (Object.keys(attrs).length > 0) node.attrs = attrs;
      const content = childrenOf(child);
      if (content.length > 0) node.content = content;
      out.push(node);
    } else if (child instanceof Y.XmlText) {
      for (const op of child.toDelta() as {
        insert: unknown;
        attributes?: Record<string, unknown>;
      }[]) {
        if (typeof op.insert !== 'string' || op.insert === '') continue;
        const node: PMNode = { type: 'text', text: op.insert };
        const marks = Object.entries(op.attributes ?? {}).map(([name, value]) => {
          // y-prosemirror suffixes overlapping marks of one type with "--<hash>".
          const type = name.replace(/--[a-zA-Z0-9+/=]{8}$/, '');
          return value && typeof value === 'object' && Object.keys(value).length > 0
            ? { type, attrs: value as Record<string, unknown> }
            : { type };
        });
        if (marks.length > 0) node.marks = marks;
        out.push(node);
      }
    }
  }
  return out;
}

const BLOCK_SEPARATED = new Set(['paragraph', 'heading', 'blockquote', 'listItem', 'codeBlock']);

/** Plain text of ProseMirror JSON: one line per block, for search and previews. */
export function proseMirrorText(node: PMNode): string {
  const lines: string[] = [];
  let current = '';
  const walk = (n: PMNode) => {
    if (n.type === 'text') current += n.text ?? '';
    else if (n.type === 'hardBreak') current += '\n';
    // A link to another document reads as the title it was made with.
    else if (n.type === 'docLink' && typeof n.attrs?.label === 'string') current += n.attrs.label;
    for (const c of n.content ?? []) walk(c);
    if (BLOCK_SEPARATED.has(n.type) && current !== '') {
      lines.push(current);
      current = '';
    }
  };
  walk(node);
  if (current !== '') lines.push(current);
  return lines.join('\n');
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * True if `server` holds edits that a device with state vector `clientSv` has
 * not seen. A device sending edits in that situation was working concurrently,
 * so its edits will be merged rather than simply appended.
 */
export function hasUnseenEdits(server: Y.Doc, clientSv: Uint8Array): boolean {
  const client = Y.decodeStateVector(clientSv);
  for (const [clientId, clock] of Y.decodeStateVector(Y.encodeStateVector(server))) {
    if ((client.get(clientId) ?? 0) < clock) return true;
  }
  return false;
}
