// PENDING @nexus/core/merge3: verbatim copy of src/components/workspace/conflict/merge.ts (develop e5b03ba).
// Replace this file with an import from "@nexus/core/merge3" once feat/monorepo is merged.

import { diffSeq } from "./diff";

/*
 * Three-way merge of two versions of a note that both started from `base`, line by line.
 *
 * Used when a save answers 409: `base` is the server text this device's edits were written
 * against, `mine` is the editor's text and `theirs` is what the server holds now. Changes on
 * different lines are combined; a line both sides changed differently, or two insertions at the
 * same spot, is a conflict and only the user can decide (null). Edits that sit next to each other
 * without overlapping (an agent appending a line under the line you are typing) merge in order.
 */

type Change = { start: number; end: number; lines: string[] };

const split = (s: string) => s.split(/\r?\n/);

/** Runs of changed lines turning `base` into `next`: base lines [start, end) become `lines`. */
function changes(base: string[], next: string[]): Change[] {
  const ops = diffSeq(base, next);
  const out: Change[] = [];
  let cur: Change | null = null;
  for (const o of ops) {
    if (o.type === "same") {
      cur = null;
      continue;
    }
    if (!cur) {
      cur = { start: o.a, end: o.a, lines: [] };
      out.push(cur);
    }
    if (o.type === "del") cur.end = o.a + 1;
    else cur.lines.push(next[o.b]);
  }
  return out;
}

const same = (x: Change, y: Change) =>
  x.start === y.start && x.end === y.end && x.lines.length === y.lines.length && x.lines.every((l, i) => l === y.lines[i]);

/** True when the two changes cannot both apply in a clear order. */
function clash(x: Change, y: Change) {
  if (x.start < y.end && y.start < x.end) return true; // both rewrite a shared line
  // Two changes starting at the same line where one only inserts: which goes first is unclear.
  return x.start === y.start && (x.start === x.end || y.start === y.end);
}

/** The merged text, or null when the two versions changed the same lines differently. */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const eol = mine.includes("\r\n") || (!mine.includes("\n") && theirs.includes("\r\n")) ? "\r\n" : "\n";
  const B = split(base);
  const a = changes(B, split(mine));
  const b = changes(B, split(theirs));
  const out: string[] = [];
  let pos = 0;
  let i = 0;
  let j = 0;
  const take = (c: Change) => {
    out.push(...B.slice(pos, c.start), ...c.lines);
    pos = c.end;
  };
  while (i < a.length || j < b.length) {
    const x = a[i];
    const y = b[j];
    if (x && y && clash(x, y)) {
      if (!same(x, y)) return null;
      take(x);
      i++;
      j++;
    } else if (x && (!y || x.start < y.start || (x.start === y.start && x.end <= y.start))) {
      take(x);
      i++;
    } else {
      take(y);
      j++;
    }
  }
  out.push(...B.slice(pos));
  return out.join(eol);
}
