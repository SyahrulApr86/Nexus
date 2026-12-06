/**
 * Quick switcher scoring. Higher is better; null means no match.
 *
 * Each query token must match the candidate one way or another, best first:
 * - substring: prefix of the text > start of a word > anywhere (earlier is better);
 * - subsequence: every character in order, rewarded for runs and for word starts;
 * - typo: a token of 4+ characters within one edit (insert, delete, substitute, swap) of a word
 *   or of a word's beginning.
 * Everything compares accent- and case-folded. The whole name equal to the query wins outright.
 */

import { fold } from "./fold";

/** A candidate folded once, so ranking 10k notes per keystroke does not refold every string. */
export type Prepared = { raw: string; folded: string; words: string[]; starts: Uint8Array };

const WORD = /[\p{L}\p{N}]+/gu;
const isAlnum = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

export function prepare(raw: string): Prepared {
  const folded = fold(raw);
  const starts = new Uint8Array(folded.length);
  const aligned = raw.length === folded.length; // camelCase needs the raw letter at the same index
  for (let i = 0; i < folded.length; i++) {
    const c = folded[i];
    const prev = folded[i - 1];
    // A word starts after a separator, or at a capital following a lowercase letter (camelCase).
    if (isAlnum(c) && (!isAlnum(prev) || (aligned && /\p{Lu}/u.test(raw[i]) && /\p{Ll}/u.test(raw[i - 1] ?? ""))))
      starts[i] = 1;
  }
  return { raw, folded, words: folded.match(WORD) ?? [], starts };
}

export function tokenize(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** True when a and b differ by at most one insertion, deletion, substitution or adjacent swap. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // substitution
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // swap
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

function tokenScore(t: string, c: Prepared): number | null {
  const s = c.folded;
  // Substring: the best occurrence, preferring the start of the text, then word starts.
  let at = s.indexOf(t);
  if (at !== -1) {
    let best = -Infinity;
    for (let n = 0; at !== -1 && n < 8; n++, at = s.indexOf(t, at + 1)) {
      const score = 100 + t.length * 4 + (at === 0 ? 60 : c.starts[at] ? 40 : 0) - Math.min(at, 30);
      if (score > best) best = score;
    }
    return best;
  }
  // Subsequence: greedy, but jump to a word start when the next character begins one later on.
  let score = 0;
  let pos = 0;
  let prev = -2;
  for (const ch of t) {
    let found = s.indexOf(ch, pos);
    if (found === -1) {
      score = -1;
      break;
    }
    if (found !== prev + 1) {
      for (let k = found; k !== -1 && k < found + 24; k = s.indexOf(ch, k + 1))
        if (c.starts[k]) {
          found = k;
          break;
        }
    }
    score += 2;
    if (found === prev + 1) score += 8;
    if (c.starts[found]) score += 10;
    score -= Math.min(found - pos, 10) * 0.5;
    prev = found;
    pos = found + 1;
  }
  if (score >= 0) return Math.min(score, 90);
  // Typo tolerance, only for tokens long enough that one edit is not most of the word.
  if (t.length >= 4) {
    for (const w of c.words) {
      if (Math.abs(w.length - t.length) > 1 && w.length < t.length) continue;
      if (
        withinOneEdit(t, w) ||
        withinOneEdit(t, w.slice(0, t.length)) ||
        withinOneEdit(t, w.slice(0, t.length + 1)) ||
        withinOneEdit(t, w.slice(0, t.length - 1))
      )
        return 30;
    }
  }
  return null;
}

/** Score of `tokens` (from tokenize) against one prepared candidate. */
export function score(tokens: readonly string[], c: Prepared): number | null {
  if (!tokens.length) return 0;
  let total = 0;
  for (const t of tokens) {
    const s = tokenScore(t, c);
    if (s === null) return null;
    total += s;
  }
  if (c.folded === tokens.join(" ")) total += 200;
  return total;
}

export type RankInput = { id: string; name: string; path: string; updatedAt: string };
export type PreparedNote<T extends RankInput> = { note: T; name: Prepared; path: Prepared; updated: number };

export function prepareNotes<T extends RankInput>(notes: readonly T[]): PreparedNote<T>[] {
  return notes.map((note) => ({ note, name: prepare(note.name), path: prepare(note.path), updated: +new Date(note.updatedAt) || 0 }));
}

/** A match only in the folder part of the path ranks below name matches. */
const PATH_PENALTY = 80;
/** Points for a note opened recently: the most recent of `recent` gets the most. */
const RECENT_BOOST = 40;

/**
 * Notes matching `query`, best first, at most `limit`. A name match beats a path-only match;
 * recently opened notes (ids in `recent`, most recent first) get a boost; ties go to the most
 * recently edited note.
 */
export function rankNotes<T extends RankInput>(
  prepared: readonly PreparedNote<T>[],
  query: string,
  recent: readonly string[] = [],
  limit = 50,
): { note: T; score: number }[] {
  const tokens = tokenize(query);
  const recentRank = new Map(recent.map((id, i) => [id, i]));
  const out: { note: T; score: number; updated: number }[] = [];
  for (const p of prepared) {
    const byName = score(tokens, p.name);
    const byPath = byName === null || tokens.length > 1 ? score(tokens, p.path) : null;
    let s = Math.max(byName ?? -Infinity, byPath === null ? -Infinity : byPath - PATH_PENALTY);
    if (s === -Infinity) continue;
    const r = recentRank.get(p.note.id);
    if (r !== undefined) s += RECENT_BOOST * (1 - r / Math.max(recent.length, 1));
    out.push({ note: p.note, score: s, updated: p.updated });
  }
  out.sort((a, b) => b.score - a.score || b.updated - a.updated);
  return out.slice(0, limit).map(({ note, score }) => ({ note, score }));
}
