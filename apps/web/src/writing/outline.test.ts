import { describe, expect, it } from 'vitest';
import { buildOutline, flatten, type OutlineEntry, subtree } from './outline.ts';

const e = (
  id: string,
  parent: string | null,
  key: string,
  extra: Partial<OutlineEntry> = {},
): OutlineEntry => ({
  id,
  project_id: 'p',
  parent_item_id: parent,
  role: 'manuscript',
  label: null,
  document_id: null,
  bookmark_id: null,
  highlight_id: null,
  edition_id: null,
  sort_key: key,
  ...extra,
});

describe('outline', () => {
  it('nests entries under their parents in sort order, depth first', () => {
    const tree = buildOutline([
      e('c2', 'part', '0002'),
      e('part', null, '0001', { label: 'Part One' }),
      e('c1', 'part', '0001'),
      e('end', null, '0002'),
      e('s1', 'c1', '0001'),
    ]);
    expect(flatten(tree).map((n) => `${n.depth}:${n.entry.id}`)).toEqual([
      '0:part',
      '1:c1',
      '2:s1',
      '1:c2',
      '0:end',
    ]);
    expect([...subtree(tree, 'c1')].sort()).toEqual(['c1', 's1']);
  });

  it('never loses an entry whose parent is missing or that would close a loop', () => {
    const tree = buildOutline([
      e('orphan', 'gone', '0003'),
      e('a', 'b', '0001'),
      e('b', 'a', '0002'),
    ]);
    expect(
      flatten(tree)
        .map((n) => n.entry.id)
        .sort(),
    ).toEqual(['a', 'b', 'orphan']);
  });
});
