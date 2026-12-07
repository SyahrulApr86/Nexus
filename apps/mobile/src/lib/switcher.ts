/**
 * Ranking for the quick switcher (the web's command palette): notes first, by how well the name
 * matches, then the folder path. Pure, so it is unit tested.
 */

export type Rankable = { id: string; name: string; path: string };

/** Higher is better; null when the text does not match at all. */
export function matchScore(text: string, query: string): number | null {
  const t = text.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - Math.min(t.length - q.length, 100);
  const at = t.indexOf(q);
  if (at > 0) {
    const wordStart = /[\s/_\-.([]/.test(t[at - 1]);
    return (wordStart ? 600 : 400) - Math.min(at, 100);
  }
  // Every query character in order (subsequence), rewarding characters that sit close together.
  let i = 0;
  let gaps = 0;
  let last = -1;
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      if (last >= 0) gaps += j - last - 1;
      last = j;
      i++;
    }
  }
  return i === q.length ? Math.max(1, 200 - gaps * 5) : null;
}

/** Notes matching `query`, best first; the name counts more than the folder path. */
export function rankNotes<T extends Rankable>(notes: readonly T[], query: string, limit = 50): T[] {
  const q = query.trim();
  if (!q) return [];
  const scored: { n: T; s: number }[] = [];
  for (const n of notes) {
    const byName = matchScore(n.name, q);
    const byPath = matchScore(n.path, q);
    const s = Math.max(byName ?? -1, byPath === null ? -1 : byPath * 0.6);
    if (s >= 0) scored.push({ n, s });
  }
  return scored
    .sort((a, b) => b.s - a.s || a.n.name.length - b.n.name.length || a.n.path.localeCompare(b.n.path))
    .slice(0, limit)
    .map((x) => x.n);
}
