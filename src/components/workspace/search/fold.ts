/**
 * Accent and case folding shared by the quick switcher, snippet highlights and jump-to-match:
 * "Café" and "cafe" compare equal, as they do in /api/search.
 */

const MARKS = /\p{M}/gu;

/** Lowercase, without combining marks (é -> e, İ -> i). */
export function fold(s: string): string {
  return s.normalize("NFD").replace(MARKS, "").toLowerCase();
}

/**
 * `text` folded, with `from[i]` / `to[i]`: the range of `text` that folded character i came from.
 * Folding can change lengths (a precomposed é is one unit in, one out; "ﬁ" stays one), so a match
 * found in the folded string maps back through these arrays.
 */
export function foldWithMap(text: string): { folded: string; from: number[]; to: number[] } {
  let folded = "";
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = fold(ch);
    // A combining mark folds to nothing: it belongs to the character before it.
    if (!f && to.length) to[to.length - 1] = i + ch.length;
    for (let k = 0; k < f.length; k++) {
      from.push(i);
      to.push(i + ch.length);
    }
    folded += f;
    i += ch.length;
  }
  return { folded, from, to };
}

/**
 * The earliest occurrence in `text` of any of `terms`, accent- and case-insensitive, as a range
 * of `text`; the longer term wins a tie. Null when none occurs (or every term is blank).
 */
export function findFirstMatch(text: string, terms: readonly string[]): { from: number; to: number } | null {
  const wanted = [...new Set(terms.map((t) => fold(t.trim())).filter(Boolean))];
  if (!wanted.length || !text) return null;
  const { folded, from, to } = foldWithMap(text);
  let best: { at: number; len: number } | null = null;
  for (const t of wanted) {
    const at = folded.indexOf(t);
    if (at === -1) continue;
    if (!best || at < best.at || (at === best.at && t.length > best.len)) best = { at, len: t.length };
  }
  if (!best) return null;
  return { from: from[best.at], to: to[best.at + best.len - 1] };
}
