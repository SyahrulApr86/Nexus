/*
 * Search query parser (pure: no database, safe to unit test). The SQL side is src/lib/search.ts.
 *
 * Syntax (operator names are case-insensitive):
 *   rea notes          every word must match. A word matches as a prefix ("rea" finds "reading"),
 *                      accent-insensitively (cafe = café), by its English or Indonesian stem
 *                      (running = run, makanan = makan) and, from 3 characters, inside a word
 *                      ("book" finds "notebook"); in that order of rank
 *   "reading list"     phrase: the words in order, the last one as a prefix
 *   -draft -"a b"      exclude (exclusions use the prefix match only); also -tag:old -(a OR b)
 *   a OR b             either side; AND (a space) binds tighter: `a b OR c` = `(a b) OR c`
 *   ( ... )            grouping
 *   file:text          note name contains text          file:"meeting notes"  file:(plan OR roadmap)
 *   path:text          note path contains text           path:Nexus/Road
 *   path:Folder/       ending in "/": the path starts with that folder   path:"Projects/"
 *   tag:#name / #name  note has the tag or a nested one   tag:work also finds #work/meetings
 *   line:(a b)         all terms on the same line         line:-x  a line without x
 *   task:text          a task line (- [ ] / - [x], * and 1. too) containing text; task:(a b)
 *   task-todo:text     an unchecked task;  task-done:text  a checked one;  task-todo: alone = any
 *   section:text       terms within one heading section (heading line to the next heading)
 *   content:text       body only, not the note name
 *   match-case:Word    case-sensitive;  ignore-case:word  the default, explicit
 *   [prop]             note has the frontmatter property  [prop:value]  [prop:"two words"]
 *                      [prop:(a OR b)]  -[prop:x]; case-insensitive, arrays match any element
 *   /regex/            POSIX regular expression on the content (case-insensitive unless
 *                      match-case:/Regex/), at most MAX_REGEX_LENGTH characters
 *
 * The parser is lenient: an unclosed quote, bracket or regex runs to the end (or is read as text),
 * unbalanced parentheses, a lone "-", a dangling OR and empty operators are ignored. A query with
 * nothing left (or only operators) returns null.
 *
 * Security: words are reduced to letters (with their combining marks), digits, "_" and "-", so they
 * can never form tsquery or regex syntax; every value reaches SQL as a bound parameter.
 */

export const MAX_QUERY_LENGTH = 200;
export const MAX_TERMS = 32; // words, phrases and operator values kept per query
const MAX_WORDS = 16; // words kept per phrase
const MAX_DEPTH = 16; // nested parentheses; a deeper "(" is ignored
/** Characters in one /regex/. A longer one is refused with a 400. */
export const MAX_REGEX_LENGTH = 100;
const MAX_PROP_NAME = 100;

export type TaskStatus = "any" | "todo" | "done";

export type QueryNode =
  | { type: "and"; children: QueryNode[] }
  | { type: "or"; children: QueryNode[] }
  | { type: "not"; child: QueryNode }
  /**
   * One word (prefix match) or a phrase (in order, last word as prefix). Case and accents are folded
   * unless `caseSensitive`. `field: "content"` skips the note name.
   */
  | { type: "text"; words: string[]; field?: "content"; caseSensitive?: true }
  | { type: "file"; value: string }
  | { type: "path"; value: string }
  /** Lowercase, without "#" or a trailing "/". */
  | { type: "tag"; value: string }
  /** `child` holds only text, and, or and not nodes. */
  | { type: "line"; child: QueryNode }
  /** `child` as for line:, or null for "any task with this status". */
  | { type: "task"; status: TaskStatus; child: QueryNode | null }
  /** `child` as for line:, matched per heading section. */
  | { type: "section"; child: QueryNode }
  /** Frontmatter property; without `value` the note only has to have it. */
  | { type: "prop"; name: string; value?: string }
  | { type: "regex"; source: string; caseSensitive?: true };

type Operator =
  | "file"
  | "path"
  | "tag"
  | "line"
  | "task"
  | "task-todo"
  | "task-done"
  | "section"
  | "content"
  | "match-case"
  | "ignore-case";
type Mode = "root" | "prop" | Operator;

type Token =
  | { t: "(" }
  | { t: ")" }
  | { t: "or" }
  | { t: "not" }
  /** `at`: where `raw` starts in the query (for term, regex and prop tokens alike). */
  | { t: "term"; raw: string; at: number }
  | { t: "regex"; source: string; raw: string; at: number }
  /** `[name]` or `[name:value]`; `value` is the raw text after the colon. */
  | { t: "prop"; name: string; value: string | null; raw: string; at: number }
  /**
   * `group`: a "(" token follows. `raw`: the source text, read as a term where operators do not nest.
   * `negated`: dashes right after the colon (line:-draft). `regex`: the value was /.../.
   * `at`: where `raw` starts; `valueAt`: where `value` starts.
   */
  | {
      t: "op";
      name: Operator;
      value: string;
      group: boolean;
      raw: string;
      negated: boolean;
      regex: boolean;
      at: number;
      valueAt: number;
    };

const OPERATOR_RE = /^(file|path|tag|line|task-todo|task-done|task|section|content|match-case|ignore-case):/i;
/** Operators whose leading dashes negate (line:-x). For file:, path: and tag: a dash is part of the value. */
const DASH_NEGATES = new Set<Operator>(["line", "task", "task-todo", "task-done", "section", "content", "match-case", "ignore-case"]);
/** A bare "#tag" token: the shape extractTags indexes (not only digits), read as tag:tag. */
const BARE_TAG_RE = /^#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)$/u;
/** A property name: no quotes, brackets, parentheses or colons. */
const PROP_NAME_RE = /^[^\s"()[\]:#][^"()[\]:]*$/u;
const isSpace = (c: string | undefined) => c !== undefined && /\s/.test(c);

function tokenize(s: string): Token[] {
  const out: Token[] = [];
  const ends = (c: string | undefined) => c === undefined || isSpace(c) || c === "(" || c === ")" || c === '"';
  const bareEnd = (from: number) => {
    let j = from;
    while (!ends(s[j])) j++;
    return j;
  };
  /** `"..."` starting at `from`; an unclosed quote runs to the end of the input. */
  const quoted = (from: number): [string, number] => {
    const close = s.indexOf('"', from + 1);
    return close === -1 ? [s.slice(from + 1), s.length] : [s.slice(from + 1, close), close + 1];
  };
  /** `/.../` starting at `from`, ending before a space, ")" or the end; null if it is not one. */
  const regexAt = (from: number): [string, number] | null => {
    let j = from + 1;
    while (j < s.length && s[j] !== "/") j += s[j] === "\\" ? 2 : 1;
    if (j >= s.length) return null;
    const next = j + 1;
    if (next < s.length && !isSpace(s[next]) && s[next] !== ")") return null;
    const source = s.slice(from + 1, j);
    return source ? [source, next] : null;
  };
  /** `[...]` starting at `from`; quotes inside may hold "]". Unclosed runs to the end. */
  const bracket = (from: number): [string, number] => {
    let j = from + 1;
    while (j < s.length && s[j] !== "]") {
      if (s[j] === '"') {
        const close = s.indexOf('"', j + 1);
        j = close === -1 ? s.length : close + 1;
      } else j++;
    }
    return [s.slice(from + 1, Math.min(j, s.length)), Math.min(j + 1, s.length)];
  };

  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isSpace(c)) {
      i++;
    } else if (c === "(" || c === ")") {
      out.push({ t: c });
      i++;
    } else if (c === '"') {
      const [raw, next] = quoted(i);
      out.push({ t: "term", raw, at: i + 1 });
      i = next;
    } else if (c === "-") {
      // Dashes glued to a term negate it; a lone "-" ("a - b", "-)") means nothing.
      let j = i;
      while (s[j] === "-") j++;
      if (j < s.length && !isSpace(s[j]) && s[j] !== ")") out.push({ t: "not" });
      i = j;
    } else if (c === "/" && regexAt(i)) {
      const [source, next] = regexAt(i)!;
      out.push({ t: "regex", source, raw: s.slice(i, next), at: i });
      i = next;
    } else if (c === "[" && s[i + 1] !== "[") {
      const [inner, next] = bracket(i);
      const raw = s.slice(i, next);
      const colon = inner.indexOf(":");
      const name = (colon === -1 ? inner : inner.slice(0, colon)).trim();
      if (name.length <= MAX_PROP_NAME && PROP_NAME_RE.test(name)) {
        out.push({ t: "prop", name, value: colon === -1 ? null : inner.slice(colon + 1), raw, at: i });
      } else {
        out.push({ t: "term", raw, at: i });
      }
      i = next;
    } else {
      const op = OPERATOR_RE.exec(s.slice(i));
      if (op) {
        const name = op[1].toLowerCase() as Operator;
        let at = i + op[0].length;
        let negated = false;
        if (DASH_NEGATES.has(name) && s[at] === "-") {
          while (s[at] === "-") at++;
          negated = true;
        }
        let value = "";
        let next = at;
        let regex = false;
        let valueAt = at;
        const re = s[at] === "/" ? regexAt(at) : null;
        if (re) {
          [value, next] = re;
          regex = true;
          valueAt = at + 1;
        } else if (s[at] === '"') {
          [value, next] = quoted(at);
          valueAt = at + 1;
        } else if (s[at] !== "(") {
          next = bareEnd(at);
          value = s.slice(at, next);
        }
        out.push({ t: "op", name, value, group: !regex && s[at] === "(", raw: s.slice(i, next), negated, regex, at: i, valueAt });
        i = next;
      } else {
        const next = bareEnd(i);
        const raw = s.slice(i, next);
        // OR is an operator unless negated: "-or" excludes the word.
        const negated = out.length > 0 && out[out.length - 1].t === "not";
        const bareTag = BARE_TAG_RE.exec(raw);
        if (bareTag)
          out.push({ t: "op", name: "tag", value: bareTag[1], group: false, raw, negated: false, regex: false, at: i, valueAt: i + 1 });
        else out.push(raw.toLowerCase() === "or" && !negated ? { t: "or" } : { t: "term", raw, at: i });
        i = next;
      }
    }
  }
  return out;
}

/** tsquery-safe words: letters (with combining marks), digits, "_" and "-". Anything else splits. */
export function toWords(raw: string): string[] {
  return raw
    .split(/[^\p{L}\p{M}\p{N}_-]+/u)
    .map((w) => w.replace(/^[-_]+|[-_]+$/g, ""))
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .slice(0, MAX_WORDS);
}

function toValue(op: "file" | "path" | "tag", raw: string): string | null {
  let v = raw.trim();
  // Tags are stored lowercase without "#"; note names and paths are stored without ".md".
  v = op === "tag" ? v.replace(/^#+/, "").replace(/\/+$/, "").toLowerCase() : v.replace(/\.md$/i, "");
  return v.trim() || null;
}

function andNode(nodes: QueryNode[]): QueryNode {
  const flat = nodes.flatMap((n) => (n.type === "and" ? n.children : [n]));
  return flat.length === 1 ? flat[0] : { type: "and", children: flat };
}

function orNode(nodes: QueryNode[]): QueryNode | null {
  const flat = nodes.flatMap((n) => (n.type === "or" ? n.children : [n]));
  if (!flat.length) return null;
  return flat.length === 1 ? flat[0] : { type: "or", children: flat };
}

function notNode(node: QueryNode): QueryNode {
  return node.type === "not" ? node.child : { type: "not", child: node };
}

function wrap(name: Operator, inner: QueryNode): QueryNode {
  if (name === "line" || name === "section") return { type: name, child: inner };
  if (name === "task") return { type: "task", status: "any", child: inner };
  if (name === "task-todo") return { type: "task", status: "todo", child: inner };
  if (name === "task-done") return { type: "task", status: "done", child: inner };
  return inner;
}

/** Where each text node's raw text sits in the query (kept out of the node so ASTs compare plainly). */
const TEXT_SPANS = new WeakMap<QueryNode, [number, number]>();

class Parser {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly budget: { terms: number },
    private readonly propName = "",
  ) {}

  /** or := and ("OR" and)* ; and := unary+ . Stops at the ")" that closes the current group. */
  parseOr(mode: Mode, depth: number): QueryNode | null {
    const branches: QueryNode[] = [];
    let current: QueryNode[] = [];
    while (this.pos < this.tokens.length) {
      const tok = this.tokens[this.pos];
      if (tok.t === ")") {
        if (depth > 0) break;
        this.pos++; // stray ")"
        continue;
      }
      if (tok.t === "or") {
        this.pos++;
        if (current.length) branches.push(andNode(current));
        current = [];
        continue;
      }
      const start = this.pos;
      const node = this.parseUnary(mode, depth);
      if (node) current.push(node);
      if (this.pos === start) this.pos++; // always make progress
    }
    if (current.length) branches.push(andNode(current));
    return orNode(branches);
  }

  private parseUnary(mode: Mode, depth: number): QueryNode | null {
    const negated = this.tokens[this.pos].t === "not";
    if (negated) this.pos++;
    const node = this.parsePrimary(mode, depth);
    return node && negated ? notNode(node) : node;
  }

  private parsePrimary(mode: Mode, depth: number): QueryNode | null {
    const tok = this.tokens[this.pos];
    if (!tok || tok.t === ")" || tok.t === "or" || tok.t === "not") return null;
    this.pos++;
    if (tok.t === "(") return this.group(mode, depth);
    if (tok.t === "term") return this.leaf(mode, tok.raw, tok.at);
    if (tok.t === "regex") {
      if (mode === "root" || mode === "ignore-case") return this.regex(tok.source, false);
      if (mode === "match-case") return this.regex(tok.source, true);
      return this.leaf(mode, tok.raw, tok.at);
    }
    // Operators and properties do not nest: inside file:( ), line:( ) and the like they are text.
    if (mode !== "root") return this.leaf(mode, tok.raw, tok.at);
    if (tok.t === "prop") return this.prop(tok.name, tok.value, depth);

    if (tok.regex) {
      if (tok.name === "match-case" || tok.name === "ignore-case") {
        const node = this.regex(tok.value, tok.name === "match-case");
        return node && tok.negated ? notNode(node) : node;
      }
      // Other operators take the regex text as words.
    }
    let inner: QueryNode | null;
    if (tok.group) {
      this.pos++; // the "(" right after the colon
      inner = this.group(tok.name, depth);
    } else {
      inner = this.leaf(tok.name, tok.value, tok.valueAt);
    }
    if (!inner) {
      // task-todo: alone means any unchecked task.
      if (tok.name.startsWith("task") && !tok.group && !tok.value.trim() && !tok.negated) return this.anyTask(tok.name);
      return null;
    }
    if (tok.negated) inner = notNode(inner);
    return wrap(tok.name, inner);
  }

  private anyTask(name: Operator): QueryNode | null {
    if (this.budget.terms >= MAX_TERMS) return null;
    this.budget.terms++;
    const status: TaskStatus = name === "task-todo" ? "todo" : name === "task-done" ? "done" : "any";
    return { type: "task", status, child: null };
  }

  /** The inside of a group whose "(" was just consumed. */
  private group(mode: Mode, depth: number): QueryNode | null {
    if (depth >= MAX_DEPTH) return null; // too deep: the "(" is dropped and its terms read in place
    const inner = this.parseOr(mode, depth + 1);
    if (this.tokens[this.pos]?.t === ")") this.pos++;
    return inner;
  }

  private regex(source: string, caseSensitive: boolean): QueryNode | null {
    if (this.budget.terms >= MAX_TERMS) return null;
    this.budget.terms++;
    return caseSensitive ? { type: "regex", source, caseSensitive: true } : { type: "regex", source };
  }

  private prop(name: string, rawValue: string | null, depth: number): QueryNode | null {
    const value = rawValue?.trim() ?? "";
    if (!value) {
      if (this.budget.terms >= MAX_TERMS) return null;
      this.budget.terms++;
      return { type: "prop", name };
    }
    if (value.startsWith("(")) {
      return new Parser(tokenize(value), this.budget, name).parseOr("prop", depth + 1);
    }
    if (value.startsWith('"')) {
      const close = value.indexOf('"', 1);
      return this.leafProp(name, close === -1 ? value.slice(1) : value.slice(1, close));
    }
    return this.leafProp(name, value);
  }

  private leafProp(name: string, raw: string): QueryNode | null {
    const value = raw.trim().replace(/^#+/, "").trim();
    if (!value || this.budget.terms >= MAX_TERMS) return null;
    this.budget.terms++;
    return { type: "prop", name, value };
  }

  /** `at`: where `raw` starts in the query, or -1 when it is not query text (a property value). */
  private leaf(mode: Mode, raw: string, at = -1): QueryNode | null {
    if (mode === "prop") return this.leafProp(this.propName, raw);
    if (this.budget.terms >= MAX_TERMS) return null;
    let node: QueryNode | null = null;
    if (mode === "file" || mode === "path" || mode === "tag") {
      const value = toValue(mode, raw);
      if (value) node = { type: mode, value };
    } else {
      const words = toWords(raw);
      if (words.length) {
        node =
          mode === "content"
            ? { type: "text", words, field: "content" }
            : mode === "match-case"
              ? { type: "text", words, caseSensitive: true }
              : { type: "text", words };
      }
    }
    if (node) this.budget.terms++;
    if (node?.type === "text" && at >= 0 && this.propName === "") TEXT_SPANS.set(node, [at, at + raw.length]);
    return node;
  }
}

/** Parse a search box query into an AST. Returns null when nothing searchable is left. */
export function parseQuery(input: string): QueryNode | null {
  return new Parser(tokenize(normalizeQuery(input)), { terms: 0 }).parseOr("root", 0);
}

/** The query as the parser reads it: bounded, NFC, without control characters. */
export function normalizeQuery(input: string): string {
  return input
    .slice(0, MAX_QUERY_LENGTH)
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cs}]/gu, " "); // control characters (NUL breaks Postgres text) and lone surrogates
}

/* ------------------------------------------------------------------ */
/* AST helpers                                                         */
/* ------------------------------------------------------------------ */

/** A positive text term: what ranking, highlighting, terms and matchCount are built from. */
export type PositiveText = { words: string[]; field?: "content"; caseSensitive?: true };

/** The text terms that are not under a negation (also inside line:, task: and section:). */
export function positiveTexts(node: QueryNode | null, negated = false): PositiveText[] {
  if (!node) return [];
  switch (node.type) {
    case "text":
      return negated ? [] : [{ words: node.words, field: node.field, caseSensitive: node.caseSensitive }];
    case "not":
      return positiveTexts(node.child, !negated);
    case "line":
    case "section":
    case "task":
      return positiveTexts(node.child, negated);
    case "and":
    case "or":
      return node.children.flatMap((c) => positiveTexts(c, negated));
    default:
      return [];
  }
}

/**
 * Where the positive text terms (not under a negation, not match-case:) sit in the query parseQuery
 * read, as [start, end) offsets into normalizeQuery(input), sorted. Operator values (path:, tag:,
 * file:, properties), regexes and excluded words are never inside one.
 */
export function positiveTextSpans(node: QueryNode | null, negated = false): [number, number][] {
  if (!node) return [];
  switch (node.type) {
    case "text": {
      const span = TEXT_SPANS.get(node);
      return negated || node.caseSensitive || !span ? [] : [span];
    }
    case "not":
      return positiveTextSpans(node.child, !negated);
    case "line":
    case "section":
    case "task":
      return node.child ? positiveTextSpans(node.child, negated) : [];
    case "and":
    case "or":
      return node.children.flatMap((c) => positiveTextSpans(c, negated)).sort((a, b) => a[0] - b[0]);
    default:
      return [];
  }
}

/** Every /regex/ in the query (negated ones too: they all reach Postgres). */
export function regexesOf(node: QueryNode | null): { source: string; caseSensitive: boolean }[] {
  if (!node) return [];
  switch (node.type) {
    case "regex":
      return [{ source: node.source, caseSensitive: !!node.caseSensitive }];
    case "not":
      return regexesOf(node.child);
    case "and":
    case "or":
      return node.children.flatMap(regexesOf);
    default:
      return [];
  }
}

/** Positive /regex/ terms, for snippets and matchCount. */
export function positiveRegexes(node: QueryNode | null, negated = false): { source: string; caseSensitive: boolean }[] {
  if (!node) return [];
  switch (node.type) {
    case "regex":
      return negated ? [] : [{ source: node.source, caseSensitive: !!node.caseSensitive }];
    case "not":
      return positiveRegexes(node.child, !negated);
    case "and":
    case "or":
      return node.children.flatMap((c) => positiveRegexes(c, negated));
    default:
      return [];
  }
}

/** Lowercased positive words and phrases for client highlighting, without duplicates. */
export function termsOf(node: QueryNode | null): string[] {
  const out = new Set<string>();
  for (const t of positiveTexts(node)) out.add(t.words.join(" ").toLowerCase());
  return [...out];
}
