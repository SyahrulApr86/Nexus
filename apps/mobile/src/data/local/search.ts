import { MARK_START, MARK_STOP, type SearchHit, type SearchResult, type SearchSort } from "@nexus/core/api-types";
import { parseQuery, positiveRegexes, positiveTexts, termsOf, type QueryNode } from "@nexus/core/search-query";
import { matchHeading } from "@nexus/core/markdown";

/** A note as local search sees it: the text this device shows, its tags and frontmatter. */
export type SearchDoc = {
  id: string;
  path: string;
  name: string;
  content: string;
  tags: string[];
  frontmatter: Record<string, unknown> | null;
  updatedAt: string;
  createdAt: string | null;
};

/** Lowercase without accents: "Café" and "cafe" match, as on the server. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_WORD = "[^\\p{L}\\p{N}_]";

/** A word as a prefix at a word start, or a phrase in order with the last word as a prefix. */
function wordsRegex(words: string[], caseSensitive: boolean, global = false): RegExp {
  const parts = words.map((w) => escape(caseSensitive ? w : fold(w)));
  return new RegExp(`(?<![\\p{L}\\p{N}_])${parts.join(`${NOT_WORD}+`)}`, `u${caseSensitive ? "" : "i"}${global ? "g" : ""}`);
}

function safeRegex(source: string, caseSensitive: boolean, global = false): RegExp | null {
  try {
    return new RegExp(source, `u${caseSensitive ? "" : "i"}${global ? "g" : ""}`);
  } catch {
    return null;
  }
}

type Scope = { name: string; text: string; folded: string; foldedName: string };

const TASK = /^\s*[-*+]\s+\[([ xX])\]\s?(.*)$/;

function sections(content: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  for (const line of content.split("\n")) {
    if (matchHeading(line) && cur.length) {
      out.push(cur.join("\n"));
      cur = [];
    }
    cur.push(line);
  }
  out.push(cur.join("\n"));
  return out;
}

function propMatches(fm: Record<string, unknown> | null, name: string, value?: string): boolean {
  if (!fm) return false;
  const key = Object.keys(fm).find((k) => k.toLowerCase() === name.toLowerCase());
  if (key === undefined) return false;
  if (value === undefined) return true;
  const want = fold(value);
  const vals = Array.isArray(fm[key]) ? (fm[key] as unknown[]) : [fm[key]];
  return vals.some((v) => v !== null && typeof v !== "object" && fold(String(v)).includes(want));
}

const scopeOf = (text: string, name = ""): Scope => ({ name, text, folded: fold(text), foldedName: fold(name) });

/** Does this note (or line, or section) satisfy the query node? */
function matches(node: QueryNode, doc: SearchDoc, scope: Scope): boolean {
  switch (node.type) {
    case "and":
      return node.children.every((c) => matches(c, doc, scope));
    case "or":
      return node.children.some((c) => matches(c, doc, scope));
    case "not":
      return !matches(node.child, doc, scope);
    case "text": {
      const re = wordsRegex(node.words, !!node.caseSensitive);
      const body = node.caseSensitive ? scope.text : scope.folded;
      const name = node.caseSensitive ? scope.name : scope.foldedName;
      return re.test(body) || (node.field !== "content" && re.test(name));
    }
    case "file":
      return fold(doc.name).includes(fold(node.value));
    case "path":
      return fold(doc.path).includes(fold(node.value));
    case "tag":
      return doc.tags.some((t) => t === node.value || t.startsWith(`${node.value}/`));
    case "prop":
      return propMatches(doc.frontmatter, node.name, node.value);
    case "regex": {
      const re = safeRegex(node.source, !!node.caseSensitive);
      return !!re && re.test(scope.text);
    }
    case "line":
      return scope.text.split("\n").some((l) => matches(node.child, doc, scopeOf(l)));
    case "section":
      return sections(scope.text).some((s) => matches(node.child, doc, scopeOf(s)));
    case "task":
      return scope.text.split("\n").some((l) => {
        const m = TASK.exec(l);
        if (!m) return false;
        const done = m[1] !== " ";
        if (node.status === "todo" && done) return false;
        if (node.status === "done" && !done) return false;
        return node.child ? matches(node.child, doc, scopeOf(m[2])) : true;
      });
  }
}

/** Where the positive terms match the content, as [start, end) ranges, sorted and not overlapping. */
function ranges(node: QueryNode | null, content: string): [number, number][] {
  const folded = fold(content);
  // Folding can change lengths (rare: "ß" stays, combining marks go): only use it when lengths agree.
  const useFold = folded.length === content.length;
  const out: [number, number][] = [];
  for (const t of positiveTexts(node)) {
    const re = wordsRegex(t.words, !!t.caseSensitive, true);
    const hay = t.caseSensitive || !useFold ? content : folded;
    for (const m of hay.matchAll(re)) out.push([m.index, m.index + m[0].length]);
  }
  for (const r of positiveRegexes(node)) {
    const re = safeRegex(r.source, r.caseSensitive, true);
    if (!re) continue;
    for (const m of content.matchAll(re)) if (m[0]) out.push([m.index, m.index + m[0].length]);
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

const AROUND = 60;

/** Up to 3 fragments around the matches, marked like the server's snippets. */
function snippetsOf(content: string, hits: [number, number][]): string[] {
  const out: string[] = [];
  let covered = -1;
  for (const [s] of hits) {
    if (out.length >= 3) break;
    if (s < covered) continue;
    const from = Math.max(0, s - AROUND);
    const to = Math.min(content.length, s + AROUND * 2);
    covered = to;
    let frag = "";
    let at = from;
    for (const [a, b] of hits) {
      if (b <= from || a >= to) continue;
      frag += content.slice(at, Math.max(at, a)) + MARK_START + content.slice(Math.max(a, from), Math.min(b, to)) + MARK_STOP;
      at = Math.min(b, to);
    }
    frag += content.slice(at, to);
    out.push(`${from > 0 ? "…" : ""}${frag.replace(/\s+/g, " ").trim()}${to < content.length ? "…" : ""}`);
  }
  return out;
}

/** Words for the FTS5 prefilter: every positive word must appear (as a prefix). */
export function ftsQuery(node: QueryNode | null): string | null {
  if (!node) return null;
  // Under an "or", a word is not required, so only top-level "and" terms prefilter.
  const required = node.type === "and" ? node.children : [node];
  const words = required
    .filter((n): n is Extract<QueryNode, { type: "text" }> => n.type === "text")
    .flatMap((n) => n.words)
    .map((w) => fold(w).replace(/"/g, ""))
    .filter((w) => /^[\p{L}\p{N}_]+$/u.test(w));
  return words.length ? words.map((w) => `"${w}"*`).join(" AND ") : null;
}

/**
 * Search over the device's copy of the vault, used while offline. The query syntax is the
 * server's (@nexus/core/search-query); matching runs here in TypeScript, so operators behave as
 * they do online, with plain prefix matching instead of the server's stemming and typo fallback.
 */
export function searchDocs(
  q: string,
  docs: SearchDoc[],
  opts: { sort?: SearchSort; offset?: number; limit?: number } = {},
): SearchResult {
  const node = parseQuery(q);
  const empty: SearchResult = { hits: [], hasMore: false, capped: false, suggestion: null, fuzzy: false, terms: [] };
  if (!node) return empty;
  const scored: (SearchHit & { score: number; created: string })[] = [];
  for (const doc of docs) {
    if (!matches(node, doc, scopeOf(doc.content, doc.name))) continue;
    const hits = ranges(node, doc.content);
    const nameHit = positiveTexts(node).some((t) => wordsRegex(t.words, !!t.caseSensitive).test(t.caseSensitive ? doc.name : fold(doc.name)));
    const snippets = snippetsOf(doc.content, hits);
    scored.push({
      id: doc.id,
      path: doc.path,
      name: doc.name,
      snippet: snippets[0] ?? "",
      snippets,
      matchCount: hits.length + (nameHit ? 1 : 0),
      updatedAt: doc.updatedAt,
      created: doc.createdAt ?? doc.updatedAt,
      score: hits.length + (nameHit ? 10 : 0),
    });
  }
  const sort = opts.sort ?? "relevance";
  scored.sort((a, b) => {
    if (sort === "modified") return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (sort === "created") return Date.parse(b.created) - Date.parse(a.created);
    if (sort === "name") return a.name.localeCompare(b.name);
    return b.score - a.score || a.path.localeCompare(b.path);
  });
  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? 50;
  const page = scored.slice(offset, offset + limit).map(({ score: _s, created: _c, ...hit }) => hit);
  return { ...empty, hits: page, hasMore: scored.length > offset + limit, terms: termsOf(node) };
}
