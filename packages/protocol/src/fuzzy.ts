/**
 * fuzzyMatch (settings-screen_20261005): the Ctrl+K quick switcher's
 * matcher. Case-insensitive subsequence test plus a simple integer score:
 * contiguous runs beat gapped matches and earlier hits beat later ones.
 * `null` means no subsequence match. Framework-free — the Svelte overlay
 * renders `fuzzyFilter`'s ordering; node tests pin the ranking.
 */

/** Best-path score of `query` as a subsequence of `target`, or null.
 * Score = +3 per char continuing a contiguous run, +1 per gapped char,
 * plus an earlier bonus of (target.length − first hit index) — so
 * 'or' ranks 'order' above 'tutor' and 'abc' ranks 'abc' above 'axbxc'.
 * The best (highest-scoring) subsequence path is taken, not the greedy
 * first one. */
export function fuzzyMatch(query: string, target: string): number | null {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (q.length > t.length) return null;
  if (q.length === 0) return 0;

  // Dynamic program over query positions: prev maps each viable target
  // index to the best score of a query prefix ending there. Channel names
  // are tiny, so the O(q·t²) worst case is free.
  let prev = new Map<number, number>();
  for (let ti = 0; ti < t.length; ti++) {
    if (t[ti] === q[0]) prev.set(ti, 1 + (t.length - ti));
  }
  if (prev.size === 0) return null;

  for (let qi = 1; qi < q.length; qi++) {
    const cur = new Map<number, number>();
    for (let ti = 0; ti < t.length; ti++) {
      if (t[ti] !== q[qi]) continue;
      let best = -Infinity;
      for (const [pIdx, pScore] of prev) {
        if (pIdx >= ti) continue;
        const s = pScore + (pIdx === ti - 1 ? 3 : 1);
        if (s > best) best = s;
      }
      if (best > -Infinity) cur.set(ti, best);
    }
    if (cur.size === 0) return null;
    prev = cur;
  }

  let best = -Infinity;
  for (const score of prev.values()) if (score > best) best = score;
  return best;
}

/** Ranked filter: matching items in descending score order; equal scores
 * keep input order (Array.sort is stable). The label defaults to the
 * item itself (string collections — the common switcher case). */
export function fuzzyFilter<T>(
  query: string,
  items: T[],
  label: (item: T) => string = (item) => String(item),
): T[] {
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const score = fuzzyMatch(query, label(item));
    if (score !== null) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.item);
}
