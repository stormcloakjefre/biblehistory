/**
 * Reading a book again (milestone 3.4): the stored file (or a better copy of
 * it) is read into the same edition, keeping what was made on the first
 * reading.
 *
 *   - Each new passage is matched to the passage it was (alignPassages in
 *     @rlw/core). A matched passage keeps its id, so highlights, bookmarks,
 *     citations and reading places on it stay; its text is replaced and the
 *     old wording kept in passage_revision (reason 'reingest').
 *   - A passage you corrected or checked keeps your text: the new reading's
 *     line positions are carried onto it instead.
 *   - Marks over passages whose text changed are found again, as after a
 *     correction (reanchorPassage); those that cannot be are flagged.
 *   - An old passage the new reading has no match for is removed, unless
 *     something of yours is on it that could not be moved: then it stays,
 *     in its old place, so nothing you made is lost.
 */
import { alignPassages, type LineBox, offsetMap, remapGeometry } from '@rlw/core';
import { sql, type Tx } from '@rlw/db';
import type { ImportedEdition, ImportedPassage } from '@rlw/importers';
import { reanchorPassage } from './corrections.ts';

const BATCH = 1000;

interface OldPassage {
  id: string;
  text: string;
  text_status: string;
  passage_key: string;
}

export interface RereadMetrics {
  passages: number;
  kept: number;
  changed: number;
  added: number;
  removed: number;
  /** Old passages kept because a mark on them could not be moved. */
  kept_old: number;
  /** Passages whose corrected or checked text was kept over the new reading. */
  corrections_kept: number;
  marks_moved: number;
  marks_need_review: number;
}

/** Read `ed` into an edition that already has text, keeping passage ids. */
export async function mergeText(
  tx: Tx,
  editionId: string,
  ed: ImportedEdition,
  ocr: { engine: string } | undefined,
  writePages: (tx: Tx) => Promise<void>,
): Promise<RereadMetrics> {
  const old = (
    await sql<OldPassage>`
      select id, text, text_status, passage_key from library.passage
       where edition_id = ${editionId} order by seq`.execute(tx)
  ).rows;
  const match = alignPassages(
    old.map((p) => p.text),
    ed.passages.map((p) => p.text),
  );
  const fts =
    (
      await sql<{ fts: string }>`
        select fts_config::text as fts from library.edition where id = ${editionId}`.execute(tx)
    ).rows[0]?.fts ?? 'english';

  // Out of the way of the new numbering and keys (both are unique per edition).
  await sql`update library.section set seq = seq + 1000000 where edition_id = ${editionId}`.execute(
    tx,
  );
  await sql`update library.passage set seq = seq + 1000000, passage_key = 'old:' || id::text
             where edition_id = ${editionId}`.execute(tx);
  await writePages(tx);

  const sectionIds = new Map<string, string>();
  for (const s of ed.sections) sectionIds.set(s.key, crypto.randomUUID());
  for (let i = 0; i < ed.sections.length; i += BATCH) {
    const chunk = ed.sections.slice(i, i + BATCH);
    await sql`
      insert into library.section (id, edition_id, parent_id, seq, kind, label, title, canon_ref)
      select id, ${editionId}, parent, seq, kind, label, title, canon
        from unnest(${chunk.map((s) => sectionIds.get(s.key))}::uuid[],
                    ${chunk.map((s) => (s.parentKey ? (sectionIds.get(s.parentKey) ?? null) : null))}::uuid[],
                    ${chunk.map((_, j) => i + j + 1)}::int[],
                    ${chunk.map((s) => s.kind)}::text[],
                    ${chunk.map((s) => s.label)}::text[],
                    ${chunk.map((s) => s.title)}::text[],
                    ${chunk.map((s) => s.canonRef)}::text[])
          as t(id, parent, seq, kind, label, title, canon)`.execute(tx);
  }

  // The rows to write: each new passage, with the id it keeps or a new one.
  const used = new Set<number>();
  let correctionsKept = 0;
  const changed: string[] = [];
  const rows = ed.passages.map((p, j) => {
    const o = match[j] === null ? null : (old[match[j] as number] as OldPassage);
    if (o) used.add(match[j] as number);
    let text = p.text;
    let geometry: LineBox[] | null = p.geometry ?? null;
    let markup = p.markup as { start: number; end: number }[];
    let pageBreaks = p.pageBreaks;
    let status = ocr ? 'ocr_unreviewed' : 'as_ingested';
    if (o && o.text !== p.text && ['user_corrected', 'verified'].includes(o.text_status)) {
      // Your correction stands; the new reading's positions are carried onto it.
      const at = offsetMap(p.text, o.text);
      text = o.text;
      geometry = geometry ? remapGeometry(geometry, at) : null;
      markup = markup.map((m) => ({ ...m, start: at(m.start), end: at(m.end) }));
      pageBreaks = pageBreaks.map((b) => ({ ...b, offset: at(b.offset) }));
      status = o.text_status;
      correctionsKept++;
    } else if (o && o.text === p.text) {
      status = o.text_status === 'as_ingested' && ocr ? 'ocr_unreviewed' : o.text_status;
    }
    if (o && text !== o.text) changed.push(o.id);
    return {
      id: o?.id ?? crypto.randomUUID(),
      existing: Boolean(o),
      p,
      text,
      geometry,
      markup,
      pageBreaks,
      status,
    };
  });

  // Old passages with no match, placed after the passage that came before them.
  const dropped = old.map((o, i) => ({ o, i })).filter(({ i }) => !used.has(i));
  const droppedIds = new Set(dropped.map((d) => d.o.id));
  const used_ = (
    await sql<{ id: string }>`
      select p.id from library.passage p
       where p.id = any(${[...droppedIds]}::uuid[])
         and (exists (select 1 from study.anchor a where a.start_passage_id = p.id or a.end_passage_id = p.id)
              or exists (select 1 from study.reading_position r where r.passage_id = p.id))`.execute(
      tx,
    )
  ).rows.map((r) => r.id);
  const holding = new Set(used_);

  // Final reading order: new passages, with held old ones in their old place.
  const newIndexOfOld = new Map<number, number>();
  match.forEach((i, j) => {
    if (i !== null) newIndexOfOld.set(i, j);
  });
  const after = new Map<number, OldPassage[]>(); // new index → held old passages after it (-1: first)
  for (const { o, i } of dropped) {
    if (!holding.has(o.id)) continue;
    let k = i - 1;
    while (k >= 0 && !newIndexOfOld.has(k)) k--;
    const j = k >= 0 ? (newIndexOfOld.get(k) as number) : -1;
    after.set(j, [...(after.get(j) ?? []), o]);
  }
  const order: ({ kind: 'new'; j: number } | { kind: 'old'; o: OldPassage })[] = [];
  for (const o of after.get(-1) ?? []) order.push({ kind: 'old', o });
  ed.passages.forEach((_, j) => {
    order.push({ kind: 'new', j });
    for (const o of after.get(j) ?? []) order.push({ kind: 'old', o });
  });
  const seqOf = new Map<string, number>();
  order.forEach((x, n) => {
    seqOf.set(x.kind === 'new' ? (rows[x.j] as (typeof rows)[number]).id : x.o.id, n + 1);
  });

  await sql`select set_config('app.text_change_reason', 'reingest', true)`.execute(tx);
  const cols = (list: typeof rows) => ({
    ids: list.map((r) => r.id),
    sections: list.map((r) => sectionIds.get(r.p.sectionKey) ?? null),
    seqs: list.map((r) => seqOf.get(r.id) as number),
    keys: list.map((r) => r.p.key),
    kinds: list.map((r) => r.p.kind),
    texts: list.map((r) => r.text),
    markups: list.map((r) => JSON.stringify(r.markup)),
    ps: list.map((r) => r.p.pageStart),
    pe: list.map((r) => r.p.pageEnd),
    pb: list.map((r) => JSON.stringify(r.pageBreaks)),
    geo: list.map((r) => (r.geometry ? JSON.stringify(r.geometry) : null)),
    status: list.map((r) => r.status),
    conf: list.map((r) => r.p.ocrConfidence ?? null),
    canon: list.map((r) => r.p.canonRef),
  });
  const existing = rows.filter((r) => r.existing);
  for (let i = 0; i < existing.length; i += BATCH) {
    const c = cols(existing.slice(i, i + BATCH));
    await sql`
      update library.passage p
         set section_id = t.section, seq = t.seq, passage_key = t.key, kind = t.kind,
             text = t.text, markup = t.markup, page_start = t.ps, page_end = t.pe,
             page_breaks = t.pb, geometry = t.geo, text_status = t.status,
             ocr_confidence = t.conf, canon_ref = t.canon
        from unnest(${c.ids}::uuid[], ${c.sections}::uuid[], ${c.seqs}::int[], ${c.keys}::text[],
                    ${c.kinds}::text[], ${c.texts}::text[], ${c.markups}::jsonb[], ${c.ps}::int[],
                    ${c.pe}::int[], ${c.pb}::jsonb[], ${c.geo}::jsonb[], ${c.status}::text[],
                    ${c.conf}::real[], ${c.canon}::text[])
          as t(id, section, seq, key, kind, text, markup, ps, pe, pb, geo, status, conf, canon)
       where p.id = t.id`.execute(tx);
  }
  const added = rows.filter((r) => !r.existing);
  for (let i = 0; i < added.length; i += BATCH) {
    const c = cols(added.slice(i, i + BATCH));
    await sql`
      insert into library.passage (id, edition_id, section_id, seq, passage_key, kind, text, markup,
                                   page_start, page_end, page_breaks, geometry, fts_config,
                                   text_status, ocr_confidence, canon_ref)
      select id, ${editionId}, section, seq, key, kind, text, markup, ps, pe, pb, geo,
             ${fts}::regconfig, status, conf, canon
        from unnest(${c.ids}::uuid[], ${c.sections}::uuid[], ${c.seqs}::int[], ${c.keys}::text[],
                    ${c.kinds}::text[], ${c.texts}::text[], ${c.markups}::jsonb[], ${c.ps}::int[],
                    ${c.pe}::int[], ${c.pb}::jsonb[], ${c.geo}::jsonb[], ${c.status}::text[],
                    ${c.conf}::real[], ${c.canon}::text[])
          as t(id, section, seq, key, kind, text, markup, ps, pe, pb, geo, status, conf, canon)`.execute(
      tx,
    );
  }
  // Held old passages: in their place, in the section around them, without
  // page positions (the pages may now be numbered differently).
  for (const [n, x] of order.entries()) {
    if (x.kind !== 'old') continue;
    const near = order
      .slice(0, n)
      .reverse()
      .concat(order.slice(n + 1))
      .find((y) => y.kind === 'new');
    const section =
      near?.kind === 'new'
        ? (sectionIds.get((ed.passages[near.j] as ImportedPassage).sectionKey) ?? null)
        : null;
    await sql`
      update library.passage
         set seq = ${n + 1}, section_id = ${section}, passage_key = ${`kept-${x.o.passage_key}`},
             page_start = null, page_end = null, page_breaks = '[]'::jsonb, geometry = null
       where id = ${x.o.id}`.execute(tx);
  }

  // Marks over changed text, and on held old passages, are found again.
  let moved = 0;
  let review = 0;
  for (const id of [...changed, ...holding]) {
    const r = await reanchorPassage(tx, id, holding);
    moved += r.moved;
    review += r.needs_review;
  }
  // A held passage with nothing left on it goes; a reading place on it moves on.
  const empty = (
    await sql<{ id: string }>`
      select p.id from library.passage p
       where p.id = any(${[...holding]}::uuid[])
         and not exists (select 1 from study.anchor a
                          where a.start_passage_id = p.id or a.end_passage_id = p.id)`.execute(tx)
  ).rows.map((r) => r.id);
  if (empty.length > 0) {
    await sql`
      update study.reading_position r
         set passage_id = coalesce(
               (select n.id from library.passage n, library.passage o
                 where o.id = r.passage_id and n.edition_id = o.edition_id
                   and n.id <> all(${empty}::uuid[]) and n.seq <= o.seq
                 order by n.seq desc limit 1),
               (select n.id from library.passage n
                 where n.edition_id = r.edition_id and n.id <> all(${empty}::uuid[])
                 order by n.seq limit 1)),
             char_offset = 0
       where r.passage_id = any(${empty}::uuid[])`.execute(tx);
    await sql`delete from library.passage where id = any(${empty}::uuid[])`.execute(tx);
  }
  const gone = [...droppedIds].filter((id) => !holding.has(id));
  if (gone.length > 0)
    await sql`delete from library.passage where id = any(${gone}::uuid[])`.execute(tx);
  // Keep the numbering dense after removals.
  await sql`
    update library.passage p set seq = n.rn
      from (select id, row_number() over (order by seq)::int as rn from library.passage
             where edition_id = ${editionId}) n
     where p.id = n.id and p.seq <> n.rn`.execute(tx);

  // Marks and reading places point at their passage's new section; the old sections go.
  await sql`
    update study.anchor a set section_id = p.section_id
      from library.passage p
     where p.id = a.start_passage_id and a.edition_id = ${editionId}
       and a.section_id is distinct from p.section_id`.execute(tx);
  await sql`
    update study.reading_position r set section_id = p.section_id
      from library.passage p
     where p.id = r.passage_id and r.edition_id = ${editionId}
       and r.section_id is distinct from p.section_id`.execute(tx);
  await sql`delete from library.section
             where edition_id = ${editionId} and id <> all(${[...sectionIds.values()]}::uuid[])
               and parent_id is null`.execute(tx);
  await sql`delete from library.section
             where edition_id = ${editionId} and id <> all(${[...sectionIds.values()]}::uuid[])`.execute(
    tx,
  );
  // Pages past the new reading's last page, when nothing points at them.
  await sql`
    delete from library.page g
     where g.edition_id = ${editionId} and g.page_index >= ${ed.pages.length}
       and not exists (select 1 from library.passage p
                        where p.edition_id = g.edition_id
                          and g.page_index in (p.page_start, p.page_end))`.execute(tx);
  // Downloaded copies fetch the new text.
  await sql`update library.edition set text_version = text_version + 1, updated_at = now()
             where id = ${editionId}`.execute(tx);

  const kept = holding.size - empty.length;
  return {
    passages: ed.passages.length,
    kept: existing.length - changed.length,
    changed: changed.length,
    added: added.length,
    removed: droppedIds.size - kept,
    kept_old: kept,
    corrections_kept: correctionsKept,
    marks_moved: moved,
    marks_need_review: review,
  };
}
