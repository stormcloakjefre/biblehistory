/**
 * Matching the passages of a book read again to the passages it had
 * (milestone 3.4), so a passage that is still there keeps its id, and with
 * it every highlight, citation and correction made on it.
 *
 * Passages whose text appears once in each reading are matched first, in
 * order (the longest increasing run of them, as in patience diff). Between
 * those, passages are paired in order by how alike their text is, so a
 * passage whose text changed a little (a better reading, a fixed typo) is
 * still matched; one that is too different counts as removed and added.
 */

const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

function trigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  const t = ` ${s} `;
  const cps = [...t];
  for (let i = 0; i + 3 <= cps.length; i++) {
    const g = cps.slice(i, i + 3).join('');
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** How alike two texts are, 0–1 (Dice coefficient over character trigrams). */
export function similarity(a: string, b: string): number {
  const x = norm(a);
  const y = norm(b);
  if (x === y) return 1;
  if (!x || !y) return 0;
  const ga = trigrams(x);
  const gb = trigrams(y);
  let shared = 0;
  let total = 0;
  for (const [g, n] of ga) {
    shared += Math.min(n, gb.get(g) ?? 0);
    total += n;
  }
  for (const n of gb.values()) total += n;
  return (2 * shared) / total;
}

/** Below this, two passages are not the same passage. */
export const MATCH_THRESHOLD = 0.5;

/**
 * For each new passage, the index of the old passage it is (or null for a
 * new one). Matches keep reading order, and each old passage is used once.
 */
export function alignPassages(before: string[], after: string[]): (number | null)[] {
  const a = before.map(norm);
  const b = after.map(norm);
  const out: (number | null)[] = b.map(() => null);

  // 1. Texts that occur exactly once on each side.
  const count = (xs: string[]) => {
    const m = new Map<string, number[]>();
    xs.forEach((x, i) => {
      m.set(x, [...(m.get(x) ?? []), i]);
    });
    return m;
  };
  const ca = count(a);
  const cb = count(b);
  const pairs: [number, number][] = [];
  for (const [t, js] of cb) {
    const is = ca.get(t);
    if (t && is?.length === 1 && js.length === 1) pairs.push([is[0] as number, js[0] as number]);
  }
  pairs.sort((p, q) => p[1] - q[1]);
  // 2. The longest run of them in the same order on both sides.
  const tails: number[] = [];
  const prev: number[] = [];
  const at: number[] = [];
  pairs.forEach(([i], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((pairs[at[mid] as number] as [number, number])[0] < i) lo = mid + 1;
      else hi = mid;
    }
    prev[k] = lo > 0 ? (at[lo - 1] as number) : -1;
    at[lo] = k;
    tails[lo] = i;
  });
  const anchors: [number, number][] = [];
  for (let k = tails.length ? (at[tails.length - 1] as number) : -1; k >= 0; k = prev[k] as number)
    anchors.unshift(pairs[k] as [number, number]);
  for (const [i, j] of anchors) out[j] = i;

  // 3. Between anchors, pair by likeness in order.
  const fill = (i0: number, i1: number, j0: number, j1: number) => {
    const n = i1 - i0;
    const m = j1 - j0;
    if (n <= 0 || m <= 0) return;
    if (n * m > 250_000) {
      // Too large to weigh every pair: walk both in step.
      let i = i0;
      for (let j = j0; j < j1 && i < i1; j++) {
        if (similarity(before[i] as string, after[j] as string) >= MATCH_THRESHOLD) out[j] = i++;
        else if (
          i + 1 < i1 &&
          similarity(before[i + 1] as string, after[j] as string) >= MATCH_THRESHOLD
        ) {
          i++;
          out[j] = i++;
        }
      }
      return;
    }
    // Best total likeness, keeping order (like an edit distance over passages).
    const w = m + 1;
    const score = new Float64Array((n + 1) * w);
    const sim = new Float64Array(n * m);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const s = similarity(before[i0 + i] as string, after[j0 + j] as string);
        sim[i * m + j] = s >= MATCH_THRESHOLD ? s : 0;
      }
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) {
        const s = sim[i * m + j] as number;
        score[i * w + j] = Math.max(
          score[(i + 1) * w + j] as number,
          score[i * w + j + 1] as number,
          s > 0 ? s + (score[(i + 1) * w + j + 1] as number) : 0,
        );
      }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      const s = sim[i * m + j] as number;
      if (s > 0 && score[i * w + j] === s + (score[(i + 1) * w + j + 1] as number)) {
        out[j0 + j] = i0 + i;
        i++;
        j++;
      } else if (score[i * w + j] === score[(i + 1) * w + j]) i++;
      else j++;
    }
  };
  let pi = 0;
  let pj = 0;
  for (const [i, j] of anchors) {
    fill(pi, i, pj, j);
    pi = i + 1;
    pj = j + 1;
  }
  fill(pi, a.length, pj, b.length);
  return out;
}
