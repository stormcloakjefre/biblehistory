/**
 * A project's outline as a tree (2.3), worked out from its entries: each
 * entry names its parent, and siblings are ordered by sort key. Pure, so the
 * writing pane, the export and the tests share it.
 */
export interface OutlineEntry {
  id: string;
  project_id: string;
  parent_item_id: string | null;
  role: 'manuscript' | 'research' | 'reference';
  label: string | null;
  document_id: string | null;
  bookmark_id: string | null;
  highlight_id: string | null;
  edition_id: string | null;
  sort_key: string;
}

export interface OutlineNode<T extends OutlineEntry = OutlineEntry> {
  entry: T;
  depth: number;
  children: OutlineNode<T>[];
}

const bySortKey = (a: OutlineEntry, b: OutlineEntry) =>
  a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.id < b.id ? -1 : 1;

/**
 * The tree of one role's entries. An entry whose parent is missing (deleted,
 * or not synced yet) or that would close a loop is shown at the top level, so
 * nothing ever disappears.
 */
export function buildOutline<T extends OutlineEntry>(entries: T[]): OutlineNode<T>[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const kids = new Map<string | null, T[]>();
  for (const e of entries) {
    const looped = e.parent_item_id !== null && (!byId.has(e.parent_item_id) || inLoop(e, byId));
    const parent = looped ? null : e.parent_item_id;
    kids.set(parent, [...(kids.get(parent) ?? []), e]);
  }
  const grow = (parent: string | null, depth: number): OutlineNode<T>[] =>
    (kids.get(parent) ?? [])
      .sort(bySortKey)
      .map((entry) => ({ entry, depth, children: grow(entry.id, depth + 1) }));
  return grow(null, 0);
}

function inLoop(e: OutlineEntry, byId: Map<string, OutlineEntry>): boolean {
  const seen = new Set<string>([e.id]);
  let p = e.parent_item_id;
  while (p) {
    if (seen.has(p)) return true;
    seen.add(p);
    p = byId.get(p)?.parent_item_id ?? null;
  }
  return false;
}

/** Depth-first: the reading order of the manuscript. */
export function flatten<T extends OutlineEntry>(nodes: OutlineNode<T>[]): OutlineNode<T>[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

/** The ids of an entry and everything under it. */
export function subtree(nodes: OutlineNode[], id: string): Set<string> {
  const found = flatten(nodes).find((n) => n.entry.id === id);
  return new Set(found ? flatten([found]).map((n) => n.entry.id) : [id]);
}

/** A key between neighbours is not needed: siblings are renumbered on every move. */
export const keyAt = (i: number) => String(i + 1).padStart(4, '0');
