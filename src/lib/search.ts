import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { note, tag } from "@/db/schema";
import { HttpError } from "@/lib/session";
import {
  MAX_QUERY_LENGTH,
  MAX_REGEX_LENGTH,
  normalizeQuery,
  parseQuery,
  positiveRegexes,
  positiveTextSpans,
  positiveTexts,
  regexesOf,
  termsOf,
  toWords,
  type PositiveText,
  type QueryNode,
} from "@/lib/search/parse";

export { MAX_QUERY_LENGTH, MAX_REGEX_LENGTH, parseQuery, termsOf, type QueryNode } from "@/lib/search/parse";

/*
 * Vault search. The query syntax and the parser live in src/lib/search/parse.ts.
 *
 * Columns (migration 0008):
 * - note.search       tsvector (nexus_simple: lowercase + unaccent), weighted name A, headings B,
 *                     tags and frontmatter values C, body D. GIN index.
 * - note.search_stem  English and Indonesian stems, name A, body D. GIN index.
 * - note.search_fold  nexus_fold(name || "\n" || content): lowercased, accent-folded text with a
 *                     trigram GIN index, for infix words, matchCount and the typo fallback.
 *
 * A word matches at one of three levels, the best it reaches; a note's tier is the worst of those
 * over its positive words (the best branch of an OR, see tierExpr), and results are ordered by tier
 * first (prefix > stem > infix), then by ts_rank over the weighted vector, an exact-name boost and a
 * small recency term:
 *   0 strict  search @@ to_tsquery('nexus_simple', 'word:*')      prefix, accent-insensitive
 *   1 stem    search_stem @@ to_tsquery('nexus_english' | 'nexus_indonesian', 'word')
 *   2 infix   search_fold LIKE '%word%'  (words of 3+ characters, trigram index)
 * Exclusions, match-case: and the per-line/section operators use the strict level only.
 *
 * Security: words are reduced to tsquery-safe characters by the parser, and every value taken from
 * the query (tsquery strings, LIKE patterns, regexes, property names) is a bound parameter; the SQL
 * text only ever contains constants. Every search runs in a transaction with a statement timeout, so
 * a slow regex, line scan or fuzzy lookup ends in a 503 (or, for the fuzzy step, no suggestion)
 * instead of holding a connection.
 */

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
/** Highest offset a search page may start at. */
export const MAX_SEARCH_OFFSET = 1_000;
/** Notes (most recently edited first) a line:/task:/section: term without required words may split. */
export const MAX_LINE_SCAN = 2_000;
/** Upper bound for one search; a timeout is reported as a 503. */
const SEARCH_TIMEOUT = "5s";
/** Upper bound for the typo-tolerant lookup; on timeout the search simply has no suggestion. */
const FUZZY_TIMEOUT = "1500ms";
const FUZZY_MAX_WORDS = 4;
const FUZZY_CANDIDATES = 40;
/** Hits at or below this count (first page) still get a "Did you mean" check. */
const FEW_HITS = 2;
const MAX_SNIPPETS = 3;
const MATCH_COUNT_WORDS = 8;
/** ts_headline joins fragments with this (a private-use character), so they can be split again. */
const FRAGMENT_SEP = "\uE000";
/** Snippet match markers (control characters, so they never collide with markdown). */
export const MARK_START = "\u0002";
export const MARK_STOP = "\u0003";
const HEADLINE_OPTS = `MaxFragments=${MAX_SNIPPETS}, MaxWords=20, MinWords=8, StartSel=${MARK_START}, StopSel=${MARK_STOP}, FragmentDelimiter=${FRAGMENT_SEP}`;

const SIMPLE = sql.raw(`'public.nexus_simple'::regconfig`);
const ENGLISH = sql.raw(`'public.nexus_english'::regconfig`);
const INDONESIAN = sql.raw(`'public.nexus_indonesian'::regconfig`);
/** A task line: "- [ ] x", "* [x] x", "1. [ ] x". The checkbox state is checked separately. */
const TASK_PREFIX = String.raw`^\s*([-*+]|[0-9]+[.)])\s+\[[ xX]\]\s*`;
const TASK_STATUS = { any: String.raw`\[[ xX]\]`, todo: String.raw`\[ \]`, done: String.raw`\[[xX]\]` } as const;
/** Splits content before each heading line (a section runs to the next heading of any level). */
const SECTION_SPLIT = String.raw`\n(?=#{1,6}[ \t])`;

export type SearchSort = "relevance" | "modified" | "created" | "name";
export const SEARCH_SORTS: readonly SearchSort[] = ["relevance", "modified", "created", "name"];

export type SearchHit = {
  id: string;
  path: string;
  name: string;
  /** First fragment, matches wrapped in MARK_START (U+0002) / MARK_STOP (U+0003); "" without text terms. */
  snippet: string;
  /** Up to 3 fragments marked like `snippet`; [] without text terms. */
  snippets: string[];
  /** Approximate occurrences of the positive terms in name and content. */
  matchCount: number;
  updatedAt: string;
};

export type SearchResult = {
  hits: SearchHit[];
  /** More hits follow at an offset a search may still start at (at most MAX_SEARCH_OFFSET). */
  hasMore: boolean;
  /** More hits follow, but past MAX_SEARCH_OFFSET, where no page can start: narrow the query. */
  capped: boolean;
  /** The whole corrected query for "Did you mean …?", or null. */
  suggestion: string | null;
  /** True when the hits come from the typo-tolerant fallback. */
  fuzzy: boolean;
  /** Positive words and phrases (lowercased) for client highlighting. */
  terms: string[];
};

export type SearchOptions = { sort?: SearchSort; offset?: number; limit?: number };

/**
 * Reads sort/offset/limit from query-string values; anything invalid falls back to the default. An
 * offset past MAX_SEARCH_OFFSET is a 400: clamping it would serve an earlier page as if it were the
 * requested one.
 */
export function parseSearchOptions(p: { sort?: string | null; offset?: string | null; limit?: string | null }): Required<SearchOptions> {
  const int = (v: string | null | undefined, def: number, min: number, max: number) => {
    const n = v != null && /^\s*\d+\s*$/.test(v) ? Number(v) : def;
    return Math.min(max, Math.max(min, n));
  };
  const sort = (SEARCH_SORTS as readonly string[]).includes(p.sort ?? "") ? (p.sort as SearchSort) : "relevance";
  const offset = int(p.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  if (offset > MAX_SEARCH_OFFSET)
    throw new HttpError(400, `offset can be at most ${MAX_SEARCH_OFFSET}. Narrow the query to reach later results.`);
  return { sort, offset, limit: int(p.limit, DEFAULT_LIMIT, 1, MAX_LIMIT) };
}

/* ------------------------------------------------------------------ */
/* tsquery sources (strings built only from parser-safe words)         */
/* ------------------------------------------------------------------ */

type Level = 0 | 1 | 2;

/**
 * `word:*`, or `(a <-> b <-> c:*)` for a phrase. `prefix: false` drops the `:*` (stems);
 * `weight` restricts to a weight class (content: = D); `join` " & " relaxes a phrase.
 */
function termSource(words: string[], opts: { prefix?: boolean; weight?: string; join?: string } = {}): string {
  const { prefix = true, weight = "", join = " <-> " } = opts;
  const label = (last: boolean) => (prefix && last ? `:*${weight}` : weight ? `:${weight}` : "");
  const parts = words.map((w, i) => `${w}${label(i === words.length - 1)}`);
  return parts.length === 1 ? parts[0] : `(${parts.join(join)})`;
}

function combine(parts: string[], type: "and" | "or"): string {
  return parts.length === 1 ? parts[0] : `(${parts.join(type === "and" ? " & " : " | ")})`;
}

const strictSource = (n: { words: string[]; field?: "content" }) =>
  termSource(n.words, { weight: n.field === "content" ? "D" : "" });
const stemSource = (n: { words: string[]; field?: "content" }) =>
  termSource(n.words, { prefix: false, weight: n.field === "content" ? "D" : "" });

/** tsquery source for the inside of line:/task:/section:, negation included (it applies per unit). */
function unitSource(node: QueryNode): string | null {
  switch (node.type) {
    case "text":
      return termSource(node.words);
    case "not": {
      const s = unitSource(node.child);
      return s && `!(${s})`;
    }
    case "and":
    case "or": {
      const parts = node.children.map(unitSource).filter((s): s is string => s !== null);
      return parts.length ? combine(parts, node.type) : null;
    }
    default:
      return null;
  }
}

/**
 * Words a note must contain somewhere for `node` to match (phrases relaxed to AND), so the GIN
 * index can narrow the candidates. null when nothing is guaranteed (e.g. a negated term).
 */
function requiredSource(node: QueryNode): string | null {
  switch (node.type) {
    case "text":
      return termSource(node.words, { join: " & " });
    case "and": {
      const parts = node.children.map(requiredSource).filter((s): s is string => s !== null);
      return parts.length ? combine(parts, "and") : null;
    }
    case "or": {
      const parts = node.children.map(requiredSource);
      return parts.every((s): s is string => s !== null) ? combine(parts as string[], "or") : null;
    }
    default:
      return null;
  }
}

/** Positive text terms with their AND/OR structure, for ranking and highlighting; null if none. */
function highlightSource(node: QueryNode, stem: boolean, negated = false): string | null {
  switch (node.type) {
    case "text":
      if (negated) return null;
      return stem ? termSource(node.words, { prefix: false }) : termSource(node.words);
    case "not":
      return highlightSource(node.child, stem, !negated);
    case "line":
    case "section":
      return highlightSource(node.child, stem, negated);
    case "task":
      return node.child && highlightSource(node.child, stem, negated);
    case "and":
    case "or": {
      const parts = node.children.map((c) => highlightSource(c, stem, negated)).filter((s): s is string => s !== null);
      return parts.length ? combine(parts, node.type) : null;
    }
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/* Conditions                                                          */
/* ------------------------------------------------------------------ */

const tsq = (config: SQL, source: string) => sql`to_tsquery(${config}, ${source})`;
const strictMatch = (source: string) => sql`${note.search} @@ ${tsq(SIMPLE, source)}`;
const stemQuery = (source: string) => sql`(${tsq(ENGLISH, source)} || ${tsq(INDONESIAN, source)})`;
const fold = (value: string) => sql`public.nexus_fold(${value})`;
/** LIKE pattern "%value%" over folded text, with `\`, `%` and `_` escaped before folding. */
const foldedContains = (value: string) => sql`'%' || ${fold(escapeLike(value))} || '%'`;

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const wordLength = (w: string) => Array.from(w).length;

/** POSIX pattern for a case-sensitive word/phrase: starts at a word boundary, last word as prefix. */
function caseSensitivePattern(words: string[]): string {
  // Words hold only letters, marks, digits, "_" and "-": none is special in a POSIX regex.
  return `(^|[^[:alnum:]_])${words.join("[^[:alnum:]_]+")}`;
}

/** A plain word of 3+ characters (not content:, not match-case:) also matches inside words. */
function hasInfixArm(node: Extract<QueryNode, { type: "text" }>): boolean {
  return !node.caseSensitive && node.words.length === 1 && node.field !== "content" && wordLength(node.words[0]) >= 3;
}

/** True when some positive top-level word has an infix arm (else level 1 and 2 are the same). */
function usesInfix(node: QueryNode): boolean {
  switch (node.type) {
    case "text":
      return hasInfixArm(node);
    case "and":
    case "or":
      return node.children.some(usesInfix);
    default:
      return false;
  }
}

/**
 * The level (0 prefix, 1 stem, 2 infix) at which `node` matches a note, as SQL; null when `node`
 * holds no top-level positive word (negations, operators and line:/task:/section: do not count).
 * A word's level is the best one it reaches; an AND is as good as its worst word (every word has to
 * match), an OR as its best branch. So "rea runs" ranks a note with "reading" and "running" (prefix
 * and stem, tier 1) above one with "area" and "runs" (infix, tier 2).
 *
 * `exact`: the expression is 2 wherever `node` does not hold, so an OR can take the best branch
 * as it is. An inexact branch (an AND with an operator or exclusion that may fail) is guarded by its
 * own condition. This also makes "tier < 2" imply "matches without the infix level", which the quick
 * relevance page in rankedPage() relies on.
 */
function tierExpr(node: QueryNode): { expr: SQL; exact: boolean } | null {
  switch (node.type) {
    case "text": {
      const strict = strictMatch(strictSource(node));
      // match-case: matches strictly or not at all; where it may not hold (in an OR) it is guarded.
      if (node.caseSensitive) return { expr: sql`0`, exact: false };
      return {
        expr: sql`(case when ${strict} then 0 when ${note.searchStem} @@ ${stemQuery(stemSource(node))} then 1 else 2 end)`,
        exact: true,
      };
    }
    case "and": {
      const all = node.children.map(tierExpr);
      const parts = all.filter((t): t is NonNullable<typeof t> => t !== null);
      if (!parts.length) return null;
      const expr = parts.length === 1 ? parts[0].expr : sql`greatest(${sql.join(parts.map((p) => p.expr), sql`, `)})`;
      return { expr, exact: parts.length === all.length && parts.every((p) => p.exact) };
    }
    case "or": {
      const parts: SQL[] = [];
      for (const child of node.children) {
        const t = tierExpr(child);
        if (!t) continue; // a branch without words (tag:, a regex) does not lift the tier
        parts.push(t.exact ? t.expr : sql`(case when ${toCondition(child, 2)} then ${t.expr} else 2 end)`);
      }
      if (!parts.length) return null;
      return { expr: parts.length === 1 ? parts[0] : sql`least(${sql.join(parts, sql`, `)})`, exact: true };
    }
    default:
      return null;
  }
}

function textCondition(node: Extract<QueryNode, { type: "text" }>, level: Level): SQL {
  const strict = strictMatch(strictSource(node));
  if (node.caseSensitive) {
    const target = node.field === "content" ? sql`${note.content}` : sql`(${note.name} || chr(10) || ${note.content})`;
    return sql`(${strict} and ${target} ~ ${caseSensitivePattern(node.words)})`;
  }
  if (level === 0) return strict;
  const parts = [strict, sql`${note.searchStem} @@ ${stemQuery(stemSource(node))}`];
  if (level === 2 && hasInfixArm(node)) parts.push(sql`${note.searchFold} like ${foldedContains(node.words[0])}`);
  return sql`(${sql.join(parts, sql` or `)})`;
}

/**
 * The body as stored folded (lowercase, no accents): search_fold without its first line (the name).
 * Per-unit operators split this instead of the raw content: nexus_simple would fold it anyway, and
 * a cheap strpos() on the folded unit can skip most units before any to_tsvector().
 */
const foldedBody = sql`substr(${note.searchFold}, strpos(${note.searchFold}, chr(10)) + 1)`;

/** A strpos() test every unit matching `node` passes (a superset of the prefix match); null if none. */
function unitPrefilter(node: QueryNode): SQL | null {
  switch (node.type) {
    case "text":
      return sql.join(
        node.words.map((w) => sql`strpos(u.unit, ${fold(w)}) > 0`),
        sql` and `,
      );
    case "and": {
      const parts = node.children.map(unitPrefilter).filter((p): p is SQL => p !== null);
      return parts.length ? sql`(${sql.join(parts, sql` and `)})` : null;
    }
    case "or": {
      const parts = node.children.map(unitPrefilter);
      return parts.every((p): p is SQL => p !== null) ? sql`(${sql.join(parts as SQL[], sql` or `)})` : null;
    }
    default:
      return null;
  }
}

/** EXISTS over the units of the body (lines, task lines or sections) matching `child`. */
function unitCondition(
  units: SQL,
  child: QueryNode | null,
  opts: { filter?: SQL; strip?: string } = {},
): SQL {
  const perUnit = child && unitSource(child);
  const text = opts.strip ? sql`regexp_replace(u.unit, ${opts.strip}, '')` : sql`u.unit`;
  const conds: SQL[] = [];
  if (opts.filter) conds.push(opts.filter);
  const prefilter = child && unitPrefilter(child);
  if (prefilter) conds.push(prefilter);
  if (perUnit) {
    // A unit without any word (blank line, "---") never matches, so line:-x skips blank lines.
    conds.push(sql`length(to_tsvector(${SIMPLE}, ${text})) > 0 and to_tsvector(${SIMPLE}, ${text}) @@ ${tsq(SIMPLE, perUnit)}`);
  }
  const where = conds.length ? sql.join(conds, sql` and `) : sql`true`;
  const any = sql`exists (select 1 from ${units} as u(unit) where ${where})`;
  const required = child && requiredSource(child);
  return required ? sql`(${strictMatch(required)} and ${any})` : any;
}

function propCondition(node: Extract<QueryNode, { type: "prop" }>): SQL {
  const object = sql`case when jsonb_typeof(${note.frontmatter}) = 'object' then ${note.frontmatter} else '{}'::jsonb end`;
  const key = sql`lower(fm.k) = lower(${node.name})`;
  if (node.value === undefined) return sql`exists (select 1 from jsonb_each(${object}) as fm(k, v) where ${key})`;
  const pattern = foldedContains(node.value);
  const scalar = (v: SQL) => sql`public.nexus_fold(${v} #>> '{}') like ${pattern}`;
  return sql`exists (select 1 from jsonb_each(${object}) as fm(k, v) where ${key} and (case jsonb_typeof(fm.v)
    when 'array' then exists (select 1 from jsonb_array_elements(fm.v) as e(el) where ${scalar(sql`e.el`)})
    when 'object' then public.nexus_fold(fm.v::text) like ${pattern}
    else ${scalar(sql`fm.v`)} end))`;
}

function toCondition(node: QueryNode, level: Level): SQL {
  switch (node.type) {
    case "text":
      return textCondition(node, level);
    case "file":
      return sql`public.nexus_fold(${note.name}) like ${foldedContains(node.value)}`;
    case "path":
      // A value ending in "/" is a folder: the path starts with it. Otherwise the path contains it.
      return node.value.endsWith("/")
        ? sql`${note.path} ilike ${`${escapeLike(node.value)}%`}`
        : sql`${note.path} ilike ${`%${escapeLike(node.value)}%`}`;
    case "tag":
      return sql`exists (select 1 from ${tag} where ${tag.noteId} = ${note.id} and (${tag.tag} = ${node.value} or ${tag.tag} like ${`${escapeLike(node.value)}/%`}))`;
    case "line":
      return unitCondition(sql`string_to_table(${foldedBody}, chr(10))`, node.child);
    case "task":
      return unitCondition(sql`string_to_table(${foldedBody}, chr(10))`, node.child, {
        filter: sql`u.unit ~ ${TASK_PREFIX} and substring(u.unit from ${String.raw`^\s*(?:[-*+]|[0-9]+[.)])\s+(\[.\])`}) ~ ${TASK_STATUS[node.status]}`,
        strip: TASK_PREFIX,
      });
    case "section":
      return unitCondition(sql`regexp_split_to_table(${foldedBody}, ${SECTION_SPLIT})`, node.child);
    case "prop":
      return propCondition(node);
    case "regex":
      return sql`${note.content} ${sql.raw(node.caseSensitive ? "~" : "~*")} ${node.source}`;
    case "not":
      // Exclusions use the strict level: -art must not drop every note containing "start".
      return sql`not (${toCondition(node.child, 0)})`;
    case "and":
    case "or":
      return sql`(${sql.join(
        node.children.map((c) => toCondition(c, level)),
        node.type === "and" ? sql` and ` : sql` or `,
      )})`;
  }
}

/**
 * A set of note ids (a superset of the matches of `node`) built only from index-backed lookups:
 * GIN on search/search_stem, trigram on search_fold and the folded name, the tag index. AND becomes
 * INTERSECT, OR becomes UNION; a node no index can narrow (negation, path:, properties, regex)
 * returns null and does not restrict. The planner does not price detoasting a tsvector or the folded
 * text per row, so with the whole condition in one WHERE it scans every note of the vault even for a
 * rare word; feeding it this id set first keeps rare words fast. `exact` means the set is exactly
 * the matches (no re-check needed), not just a superset.
 *
 * Other vaults: the search indexes lead with vault_id (btree_gin, migration 0009). An arm whose index
 * match must be re-checked on the row (trigram LIKE, a phrase or a weight-restricted tsquery: each
 * re-check detoasts the folded text or the vector) is limited to the vault, so the index scan skips
 * other tenants' notes instead of re-checking them. A plain word's tsvector match needs no re-check
 * (other tenants' matches cost an index entry and a heap visit, not a detoast), and there a vault
 * filter would let the planner, which does not price detoasting, prefer "every note of the vault,
 * filtered" over the index for common words (several times slower); the outer query applies the
 * vault filter instead.
 */
type Candidates = { ids: SQL; exact: boolean };

function candidates(node: QueryNode, vaultId: string, infix: boolean): Candidates | null {
  const ids = (cond: SQL) => sql`select ${note.id} from ${note} where ${note.vaultId} = ${vaultId} and ${cond}`;
  const anyVaultIds = (cond: SQL) => sql`select ${note.id} from ${note} where ${cond}`;
  switch (node.type) {
    case "text": {
      // A phrase (<->) or content: (weight D) is re-checked on the row; a plain word is not.
      const tsIds = node.words.length > 1 || node.field === "content" ? ids : anyVaultIds;
      const arms = [tsIds(strictMatch(strictSource(node)))];
      if (!node.caseSensitive) {
        arms.push(tsIds(sql`${note.searchStem} @@ ${stemQuery(stemSource(node))}`));
        if (infix && hasInfixArm(node)) arms.push(ids(sql`${note.searchFold} like ${foldedContains(node.words[0])}`));
      }
      // The arms are exactly textCondition() at that level; match-case: also needs its regex.
      return { ids: sql.join(arms, sql` union `), exact: !node.caseSensitive };
    }
    case "file":
      return { ids: ids(sql`public.nexus_fold(${note.name}) like ${foldedContains(node.value)}`), exact: true };
    case "tag":
      return {
        ids: sql`select ${tag.noteId} from ${tag} where ${tag.vaultId} = ${vaultId} and (${tag.tag} = ${node.value} or ${tag.tag} like ${`${escapeLike(node.value)}/%`})`,
        exact: true,
      };
    case "line":
    case "section": {
      const required = requiredSource(node.child);
      return required ? { ids: anyVaultIds(strictMatch(required)), exact: false } : null;
    }
    case "task": {
      const required = node.child && requiredSource(node.child);
      return required ? { ids: anyVaultIds(strictMatch(required)), exact: false } : null;
    }
    case "and": {
      const all = node.children.map((c) => candidates(c, vaultId, infix));
      const parts = all.filter((c): c is Candidates => c !== null);
      if (!parts.length) return null;
      return {
        ids: sql.join(parts.map((p) => sql`(${p.ids})`), sql` intersect `),
        exact: parts.length === all.length && parts.every((p) => p.exact),
      };
    }
    case "or": {
      const parts = node.children.map((c) => candidates(c, vaultId, infix));
      if (!parts.every((c): c is Candidates => c !== null)) return null;
      return {
        ids: sql.join((parts as Candidates[]).map((p) => sql`(${p.ids})`), sql` union `),
        exact: (parts as Candidates[]).every((p) => p.exact),
      };
    }
    default:
      return null;
  }
}

/** True when some line:/task:/section: term has no words the index could narrow it by. */
export function needsLineScan(node: QueryNode): boolean {
  switch (node.type) {
    case "line":
    case "section":
      return requiredSource(node.child) === null;
    case "task":
      return node.child === null || requiredSource(node.child) === null;
    case "not":
      return needsLineScan(node.child);
    case "and":
    case "or":
      return node.children.some(needsLineScan);
    default:
      return false;
  }
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function pgCode(err: unknown): unknown {
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.cause?.code ?? e.code;
}
function pgMessage(err: unknown): string {
  const e = err as { message?: unknown; cause?: { message?: unknown } };
  return String(e.cause?.message ?? e.message ?? "");
}

/** Refuses an over-long or invalid /regex/ with a 400 before the search runs. */
async function validateRegexes(tx: Tx, ast: QueryNode | null) {
  for (const { source } of regexesOf(ast)) {
    if (source.length > MAX_REGEX_LENGTH)
      throw new HttpError(400, `A /regex/ can be at most ${MAX_REGEX_LENGTH} characters.`);
    try {
      await tx.execute(sql`select '' ~ ${source}`);
    } catch (err) {
      const code = pgCode(err);
      if (code === "2201B" || code === "54001") {
        // Postgres' message names the problem ("parentheses () not balanced"), not the input.
        const detail = pgMessage(err).replace(/^invalid regular expression:\s*/i, "");
        throw new HttpError(400, `Invalid regular expression${detail ? `: ${detail}` : ""}.`);
      }
      throw err;
    }
  }
}

/** Search one vault: a page of hits plus paging, typo-fallback and highlight info. */
export async function search(vaultId: string, q: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const { sort, offset, limit } = parseSearchOptions({
    sort: opts.sort,
    offset: opts.offset?.toString(),
    limit: opts.limit?.toString(),
  });
  const query = normalizeQuery(q);
  const ast = parseQuery(query);
  const page = { sort, offset, limit };

  const first = capPage(await guarded(ast, (tx) => rankedPage(tx, vaultId, ast, page)), offset);
  const result: SearchResult = { ...first, suggestion: null, fuzzy: false, terms: termsOf(ast) };
  if (offset > 0 || first.hits.length > FEW_HITS || !ast) return result;

  // Few or no hits: look for a better spelling of the words that do not occur in the vault.
  const corrected = await suggestQuery(vaultId, query, ast);
  if (!corrected) return result;
  const correctedAst = parseQuery(corrected);
  const second = await guarded(correctedAst, (tx) => rankedPage(tx, vaultId, correctedAst, page))
    .then((r) => capPage(r, offset))
    .catch(() => null);
  if (!second || second.hits.length <= first.hits.length) return result;
  if (first.hits.length === 0) {
    return { ...second, suggestion: corrected, fuzzy: true, terms: termsOf(correctedAst) };
  }
  return { ...result, suggestion: corrected };
}

/** hasMore only while the next page's offset is one a search accepts; past that, `capped`. */
function capPage(r: { hits: SearchHit[]; hasMore: boolean }, offset: number): { hits: SearchHit[]; hasMore: boolean; capped: boolean } {
  const beyond = offset + r.hits.length > MAX_SEARCH_OFFSET;
  return { hits: r.hits, hasMore: r.hasMore && !beyond, capped: r.hasMore && beyond };
}

/** Runs `fn` in a transaction under the search timeout, mapping Postgres errors to HttpErrors. */
async function guarded<T>(ast: QueryNode | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local statement_timeout = '${SEARCH_TIMEOUT}'`));
      // The planner does not price detoasting a tsvector or the folded text per row, so it picks a
      // sequential scan over the GIN/trigram indexes even for rare words. Index paths are always
      // available for word terms; a query with none (e.g. only a regex) still scans.
      await tx.execute(sql.raw(`set local enable_seqscan = off`));
      await validateRegexes(tx, ast);
      return fn(tx);
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const code = pgCode(err);
    if (code === "57014") {
      // query_canceled: the statement timeout
      if (ast && regexesOf(ast).length)
        throw new HttpError(503, "That /regex/ search took too long. Make it more specific or add a word it must contain.");
      if (ast && needsLineScan(ast))
        throw new HttpError(503, "That line: search took too long. Add a word it must contain.");
      throw new HttpError(503, "That search took too long. Try a more specific query.");
    }
    if (code === "2201B" || code === "54001") throw new HttpError(400, "Invalid regular expression.");
    throw err;
  }
}

type PageRow = {
  id: string;
  path: string;
  name: string;
  updated_at: string | Date;
  snippet: string | null;
  infix_window: string | null;
  match_count: number | string | null;
  tier: number | null;
};

function toIso(v: string | Date): string {
  if (v instanceof Date) return v.toISOString();
  // timestamp without time zone, stored in UTC (drizzle reads it the same way).
  return new Date(`${v.replace(" ", "T")}Z`).toISOString();
}

/**
 * One page. By relevance, infix-only matches rank last (tier 2), and the infix arm is the costly
 * one on common words (a trigram recheck of every note's folded text). So the page is first built
 * without it; when that already fills the page and the row after it is still tier 0 or 1, no infix
 * match could have made it onto the page and the result is final.
 */
async function rankedPage(
  tx: Tx,
  vaultId: string,
  ast: QueryNode | null,
  page: Required<SearchOptions>,
): Promise<{ hits: SearchHit[]; hasMore: boolean }> {
  // Sound for every query shape: a note that needs the infix level always lands in tier 2 (tierExpr).
  if (page.sort === "relevance" && ast && usesInfix(ast)) {
    const quick = await runPage(tx, vaultId, ast, page, false);
    if (quick.hasMore && quick.nextTier !== null && quick.nextTier <= 1) return quick;
  }
  return runPage(tx, vaultId, ast, page, true);
}

async function runPage(
  tx: Tx,
  vaultId: string,
  ast: QueryNode | null,
  page: Required<SearchOptions>,
  infix: boolean,
): Promise<{ hits: SearchHit[]; hasMore: boolean; nextTier: number | null }> {
  const scope: SQL[] = [sql`${note.vaultId} = ${vaultId}`];
  if (ast && needsLineScan(ast)) {
    // Bounded: only the most recently edited notes are split into lines or sections.
    scope.push(
      sql`${note.id} in (select r.id from ${note} as r where r.vault_id = ${vaultId} order by r.updated_at desc limit ${MAX_LINE_SCAN})`,
    );
  }
  const cand = ast && candidates(ast, vaultId, infix);
  // The candidates come first, behind a fence ("offset 0"): otherwise the planner may test the full
  // condition on every note of the vault before joining. The subquery keeps the table's name, so
  // the condition's column references (and correlated tag lookups) still resolve.
  // An exact set has nothing left to test, and then the plain join plans better (in parallel).
  const from =
    cand && !cand.exact
      ? sql`(select * from ${note} where ${note.vaultId} = ${vaultId} and ${note.id} in (${cand.ids}) offset 0) as ${note}`
      : sql`${note}`;
  if (cand?.exact) scope.push(sql`${note.id} in (${cand.ids})`);
  // An exact candidate set needs no re-check (which would detoast every candidate's vectors again).
  if (ast && !cand?.exact) scope.push(sql`(${toCondition(ast, infix ? 2 : 1)})`);
  const where = sql.join(scope, sql` and `);

  const texts = positiveTexts(ast);
  const regexes = positiveRegexes(ast);
  const hq = ast && highlightSource(ast, false);
  const sq = ast && highlightSource(ast, true);
  const hasText = texts.length > 0 || regexes.length > 0;

  let order: SQL;
  let rankCols = sql``;
  let tierJoin = sql``;
  if (page.sort === "modified") order = sql`${note.updatedAt} desc, ${note.path} asc`;
  else if (page.sort === "created") order = sql`${note.createdAt} desc, ${note.path} asc`;
  else if (page.sort === "name") order = sql`lower(${note.name}) asc, ${note.path} asc`;
  else if (hq && sq) {
    const joined = texts.map((t) => t.words.join(" ")).join(" ");
    // The tier comes from a lateral (below); only the vector that matched is ranked. ts_rank, not
    // ts_rank_cd: the cover density pass costs as much again on common words, and the tier and the
    // A-D weights already carry most of the ordering.
    const tier = (ast && tierExpr(ast)?.expr) ?? sql`0`;
    rankCols = sql`, t.tier,
      case t.tier when 0 then ts_rank(${note.search}, ${tsq(SIMPLE, hq)}, 32)
        when 1 then 0.5 * greatest(ts_rank(${note.search}, ${tsq(SIMPLE, hq)}, 32), ts_rank(${note.searchStem}, ${stemQuery(sq)}, 32))
        else 0 end
        + case when public.nexus_fold(${note.name}) = ${fold(joined)} then 1 else 0 end
        + 0.01 / (1 + extract(epoch from (now() - ${note.updatedAt})) / 86400) as score`;
    tierJoin = sql`cross join lateral (select ${tier} as tier) as t`;
    order = sql`tier asc, score desc, ${note.updatedAt} desc, ${note.path} asc`;
  } else if (hasText) {
    order = sql`${note.updatedAt} desc, ${note.path} asc`;
  } else {
    order = sql`${note.path} asc`;
  }

  // Snippet: the plain headline, then the stemmed ones, then a regex window marked in SQL, then
  // (infix only) a raw window around the first occurrence that is marked here. The stemmed
  // headlines also take the prefix words (stemmed like the text), so a tier-1 note that mixes
  // prefix and stem matches ("rea runs" on "reading and running") gets both marked; such a note
  // starts with them, as the plain headline would mark only its prefix words.
  const opts = HEADLINE_OPTS;
  const byTier = !!(hq && sq) && page.sort === "relevance";
  const layers: { name: string; expr: SQL }[] = [];
  if (hq) {
    const plain = sql`ts_headline(${SIMPLE}, p.content, ${tsq(SIMPLE, hq)}, ${opts})`;
    layers.push({ name: "h1", expr: byTier ? sql`case when p.tier = 1 then null else ${plain} end` : plain });
  }
  if (sq) {
    const stemmed = (config: SQL) => (hq ? sql`(${tsq(config, sq)} || ${tsq(config, hq)})` : tsq(config, sq));
    layers.push({ name: "h2", expr: sql`ts_headline(${ENGLISH}, p.content, ${stemmed(ENGLISH)}, ${opts})` });
    layers.push({ name: "h3", expr: sql`ts_headline(${INDONESIAN}, p.content, ${stemmed(INDONESIAN)}, ${opts})` });
  }
  if (byTier && hq) {
    // A tier-1 note whose stemmed headlines marked nothing: the plain one it skipped.
    layers.push({
      name: "h1b",
      expr: sql`case when p.tier = 1 then ts_headline(${SIMPLE}, p.content, ${tsq(SIMPLE, hq)}, ${opts}) else h1.s end`,
    });
  }
  if (regexes.length) {
    const { source, caseSensitive } = regexes[0];
    const flags = caseSensitive ? "" : "i";
    // A regex that can match empty text (/x*/, /a?/) would get an empty mark pair between every two
    // characters: such a regex gets a plain window instead (it marks nothing useful anyway).
    layers.push({
      name: "h4",
      expr: sql`case when '' ~ ${source} then substr(p.content, 1, 240) else regexp_replace(substr(p.content, greatest(regexp_instr(p.content, ${source}, 1, 1, 0, ${flags}) - 80, 1), 240), ${source}, ${`${MARK_START}\\&${MARK_STOP}`}, ${`${flags}g`}) end`,
    });
  }
  const laterals: SQL[] = [];
  let prev: string | null = null;
  for (const layer of layers) {
    const expr: SQL = prev
      ? sql`case when strpos(${sql.raw(prev)}.s, chr(2)) > 0 then ${sql.raw(prev)}.s else ${layer.expr} end`
      : layer.expr;
    // "offset 0" keeps each layer a separate subquery: inlined, every later layer would repeat the
    // earlier ts_headline() calls (twice per layer), doubling the work with each layer.
    laterals.push(sql`left join lateral (select ${expr} as s offset 0) as ${sql.raw(layer.name)} on true`);
    prev = layer.name;
  }
  const snippetCol = prev ? sql`${sql.raw(prev)}.s` : sql`null::text`;

  const infixWords = texts.filter((t) => t.words.length === 1 && !t.caseSensitive && wordLength(t.words[0]) >= 3).map((t) => t.words[0]);
  const infixCol =
    infixWords.length && prev
      ? sql`case when strpos(${sql.raw(prev)}.s, chr(2)) > 0 then null else substr(p.content, greatest(strpos(public.nexus_fold(p.content), ${fold(infixWords[0])}) - 80, 1), 240) end`
      : infixWords.length
        ? sql`substr(p.content, greatest(strpos(public.nexus_fold(p.content), ${fold(infixWords[0])}) - 80, 1), 240)`
        : sql`null::text`;

  const countWords = [...new Set(texts.flatMap((t) => t.words.map((w) => w.toLowerCase())))].slice(0, MATCH_COUNT_WORDS);
  const counts: SQL[] = countWords.map(
    (w) => sql`(length(p.search_fold) - length(replace(p.search_fold, ${fold(w)}, ''))) / greatest(length(${fold(w)}), 1)`,
  );
  for (const { source, caseSensitive } of regexes.slice(0, 2)) {
    // regexp_count, not regexp_matches: no array per match. A regex that matches empty text would
    // count every character position of the note, so it adds nothing.
    counts.push(sql`(case when '' ~ ${source} then 0 else regexp_count(p.content, ${source}, 1, ${caseSensitive ? "" : "i"}) end)`);
  }
  const countCol = counts.length ? sql.join(counts, sql` + `) : sql`0`;

  const rows = (await tx.execute(sql`
    with p0 as (
      select ${note.id} as id, ${note.path} as path, ${note.name} as name, ${note.updatedAt} as updated_at,
        ${note.createdAt} as created_at, ${note.content} as raw_content, ${note.searchFold} as search_fold ${rankCols}
      from ${from} ${tierJoin}
      where ${where}
      order by ${order}
      offset ${page.offset} limit ${page.limit + 1}
    ),
    -- Snippets see the content without the marker and fragment-separator characters it may hold.
    p as (select p0.*, translate(p0.raw_content, chr(2) || chr(3) || chr(57344), '') as content from p0)
    select p.id, p.path, p.name, p.updated_at, ${hq && sq && page.sort === "relevance" ? sql`p.tier` : sql`null::int`} as tier,
      ${hasText ? snippetCol : sql`null::text`} as snippet,
      ${hasText ? infixCol : sql`null::text`} as infix_window,
      ${hasText ? countCol : sql`0`} as match_count
    from p ${sql.join(hasText ? laterals : [], sql` `)}
    order by ${sql.raw(orderOuter(page.sort, !!(hq && sq), hasText))}
  `)) as unknown as PageRow[];

  const hasMore = rows.length > page.limit;
  const markWords = texts.flatMap((t) => (t.words.length === 1 ? t.words : [t.words.join(" ")]));
  const hits = rows.slice(0, page.limit).map((r): SearchHit => {
    let snippets: string[] = [];
    if (hasText) {
      const raw = r.snippet && r.snippet.includes(MARK_START) ? r.snippet : r.infix_window ? markFolded(r.infix_window, markWords) : r.snippet ?? "";
      snippets = raw
        .split(FRAGMENT_SEP)
        .map((s) => s.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, MAX_SNIPPETS);
    }
    return {
      id: r.id,
      path: r.path,
      name: r.name,
      snippet: snippets[0] ?? "",
      snippets,
      matchCount: hasText ? Math.max(0, Math.round(Number(r.match_count ?? 0))) : 0,
      updatedAt: toIso(r.updated_at),
    };
  });
  const next = rows[page.limit];
  return { hits, hasMore, nextTier: next && next.tier != null ? Number(next.tier) : null };
}

/** The outer ORDER BY (over the CTE's columns), matching the inner one. Constant SQL only. */
function orderOuter(sort: SearchSort, ranked: boolean, hasText: boolean): string {
  if (sort === "modified") return "p.updated_at desc, p.path asc";
  if (sort === "created") return "p.created_at desc, p.path asc";
  if (sort === "name") return "lower(p.name) asc, p.path asc";
  if (ranked) return "p.tier asc, p.score desc, p.updated_at desc, p.path asc";
  if (hasText) return "p.updated_at desc, p.path asc";
  return "p.path asc";
}

/** Folds a character the way nexus_fold does closely enough for marking (lowercase, no marks). */
function foldChar(c: string): string {
  return c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Wraps occurrences of `words` (case- and accent-insensitive) in MARK_START/MARK_STOP. Used for infix-only hits,
 * where ts_headline has no whole word to mark. No regex is built from user text.
 */
export function markFolded(text: string, words: string[]): string {
  const chars = Array.from(text);
  let folded = "";
  const map: number[] = []; // folded index -> chars index
  chars.forEach((c, i) => {
    const f = foldChar(c);
    for (let k = 0; k < f.length; k++) map.push(i);
    folded += f;
  });
  const needles = [...new Set(words.map((w) => Array.from(w).map(foldChar).join("")).filter(Boolean))];
  const marks: [number, number][] = [];
  for (const n of needles) {
    let at = folded.indexOf(n);
    while (at !== -1) {
      marks.push([map[at], map[at + n.length - 1] + 1]);
      at = folded.indexOf(n, at + n.length);
    }
  }
  if (!marks.length) return text;
  marks.sort((a, b) => a[0] - b[0]);
  let out = "";
  let pos = 0;
  for (const [s, e] of marks) {
    if (s < pos) continue; // overlapping
    out += chars.slice(pos, s).join("") + MARK_START + chars.slice(s, e).join("") + MARK_STOP;
    pos = e;
  }
  return out + chars.slice(pos).join("");
}

/* ------------------------------------------------------------------ */
/* Typo tolerance                                                      */
/* ------------------------------------------------------------------ */

/**
 * The query with misspelt words replaced by the closest word in the vault, or null. Only positive
 * plain words of 3+ letters that occur nowhere in the vault (not even as a prefix) are corrected.
 * Candidate notes come from the trigram index: a note that holds a word within two edits of the
 * misspelt one holds at least one of its pieces unchanged (typoPieces), and a LIKE on a piece is a
 * cheap check, unlike word similarity against a whole note. The replacement is the most similar of
 * those notes' own words. A bounded number of notes is read, all under FUZZY_TIMEOUT: a slow lookup
 * means no suggestion.
 */
async function suggestQuery(vaultId: string, query: string, ast: QueryNode): Promise<string | null> {
  const words = [
    ...new Set(
      positiveTexts(ast)
        .filter((t: PositiveText) => !t.caseSensitive)
        .flatMap((t) => t.words)
        .filter((w) => /^[\p{L}\p{M}]+$/u.test(w) && wordLength(w) >= 3 && wordLength(w) <= 32),
    ),
  ].slice(0, FUZZY_MAX_WORDS);
  if (!words.length) return null;

  let replacements: Map<string, string>;
  try {
    replacements = await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local statement_timeout = '${FUZZY_TIMEOUT}'`));
      await tx.execute(sql.raw(`set local enable_seqscan = off`)); // see candidates()
      const out = new Map<string, string>();
      for (const w of words) {
        const found = (await tx.execute(sql`
          select exists (
            select 1 from ${note} as n
            where n.vault_id = ${vaultId} and n.id in (select ${note.id} from ${note} where ${strictMatch(termSource([w]))})
          ) as found
        `)) as unknown as { found: boolean }[];
        if (found[0]?.found) continue;
        const len = wordLength(w);
        const best = (await tx.execute(sql`
          select u.lexeme as word
          from (
            select n.search from ${note} as n
            where n.vault_id = ${vaultId} and n.id in (
              select ${note.id} from ${note}
              where ${note.vaultId} = ${vaultId}
                and (${sql.join(typoPieces(w).map((piece) => sql`${note.searchFold} like ${foldedContains(piece)}`), sql` or `)})
            )
            limit ${FUZZY_CANDIDATES}
          ) as c, unnest(c.search) as u
          where length(u.lexeme) between ${Math.max(2, len - 2)} and ${len + 3}
            and u.lexeme ~ '^[[:alpha:]]+$'
            and u.lexeme <> ${fold(w)}
            and similarity(u.lexeme, ${fold(w)}) >= 0.4
          group by u.lexeme
          order by max(similarity(u.lexeme, ${fold(w)})) desc, count(*) desc, u.lexeme asc
          limit 1
        `)) as unknown as { word: string }[];
        const replacement = best[0]?.word;
        // Lexemes come from the vault; keep only what the parser would read back as one word.
        if (replacement && toWords(replacement).join(" ") === replacement) out.set(w, replacement);
      }
      return out;
    });
  } catch (err) {
    if (pgCode(err) === "57014") return null; // too slow: no suggestion
    throw err;
  }
  if (!replacements.size) return null;

  const corrected = correctQuery(query, positiveTextSpans(ast), replacements).slice(0, MAX_QUERY_LENGTH);
  return corrected !== query ? corrected : null;
}

/**
 * `query` with the misspelt words replaced, but only inside `spans` (the positive text terms as the
 * parser read them), so the same word as an operator value (path:, tag:, file:, a property) or an
 * excluded word keeps its spelling.
 */
export function correctQuery(query: string, spans: [number, number][], replacements: Map<string, string>): string {
  let out = "";
  let pos = 0;
  for (const [start, end] of spans) {
    if (start < pos) continue; // overlapping (never expected)
    let part = query.slice(start, end);
    for (const [from, to] of replacements) part = replaceWord(part, from, to);
    out += query.slice(pos, start) + part;
    pos = end;
  }
  return out + query.slice(pos);
}

/**
 * Pieces of a word, one of which survives any one edit (two from 9 characters): two halves, or three
 * thirds from 9 characters, each at least 3 characters for the trigram index. Words under 6
 * characters use their first and last 3 characters (overlapping), a weaker guarantee.
 */
export function typoPieces(word: string): string[] {
  const chars = Array.from(word);
  const n = chars.length;
  if (n <= 3) return [word];
  if (n < 6) return [chars.slice(0, 3).join(""), chars.slice(n - 3).join("")];
  const k = n >= 9 ? 3 : 2;
  const out: string[] = [];
  for (let i = 0; i < k; i++) out.push(chars.slice(Math.round((i * n) / k), Math.round(((i + 1) * n) / k)).join(""));
  return out;
}

/** Replaces whole-word occurrences of `from` (case-insensitive) without building a regex from it. */
function replaceWord(text: string, from: string, to: string): string {
  const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(c);
  // toLowerCase can change the length of a few characters; then match case-sensitively.
  const lower = text.toLowerCase().length === text.length ? text.toLowerCase() : text;
  const needle = lower === text ? from : from.toLowerCase();
  let out = "";
  let pos = 0;
  let at = lower.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length;
    if (!isWordChar(text[at - 1]) && !isWordChar(text[end])) {
      out += text.slice(pos, at) + to;
      pos = end;
    }
    at = lower.indexOf(needle, end);
  }
  return out + text.slice(pos);
}
