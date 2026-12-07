import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/session";
import {
  MARK_START,
  MARK_STOP,
  correctQuery,
  needsLineScan,
  parseQuery,
  parseSearchOptions,
  markFolded,
  typoPieces,
} from "@/lib/search";
import { MAX_TERMS, positiveRegexes, positiveTextSpans, positiveTexts, regexesOf, termsOf, toWords } from "@nexus/core/search-query";

const text = (...words: string[]) => ({ type: "text", words });

describe("parseQuery: bare #tag (contract R6)", () => {
  it("reads a bare #tag exactly like tag:tag", () => {
    expect(parseQuery("#work")).toEqual(parseQuery("tag:work"));
    expect(parseQuery("#Work/Meetings")).toEqual({ type: "tag", value: "work/meetings" });
    expect(parseQuery("roadmap #work")).toEqual(parseQuery("roadmap tag:work"));
    expect(parseQuery("-#draft")).toEqual(parseQuery("-tag:draft"));
    expect(parseQuery("#a OR #b")).toEqual(parseQuery("tag:a OR tag:b"));
  });

  it("leaves text that is not tag-shaped alone", () => {
    expect(parseQuery("#2024")).toEqual({ type: "text", words: ["2024"] });
    expect(parseQuery('"#work"')).toEqual({ type: "text", words: ["work"] });
    expect(parseQuery("#")).toBeNull();
  });

  it("reads #tag as a plain word inside another operator, where operators do not nest", () => {
    expect(parseQuery("line:(#work plan)")).toEqual({
      type: "line",
      child: { type: "and", children: [{ type: "text", words: ["work"] }, { type: "text", words: ["plan"] }] },
    });
  });
});

describe("parseQuery: negated line terms", () => {
  it("reads line:-x as line:(-x), not as line:x", () => {
    const expected = { type: "line", child: { type: "not", child: { type: "text", words: ["draft"] } } };
    expect(parseQuery("line:-draft")).toEqual(expected);
    expect(parseQuery("line:(-draft)")).toEqual(expected);
    expect(parseQuery('line:-"rough draft"')).toEqual({
      type: "line",
      child: { type: "not", child: { type: "text", words: ["rough", "draft"] } },
    });
    expect(parseQuery("line:-(a OR b)")).toEqual({
      type: "line",
      child: {
        type: "not",
        child: { type: "or", children: [{ type: "text", words: ["a"] }, { type: "text", words: ["b"] }] },
      },
    });
  });

  it("keeps a dash in file:, path: and tag: values", () => {
    expect(parseQuery("file:-draft")).toEqual({ type: "file", value: "-draft" });
    expect(parseQuery("line:-")).toBeNull();
  });
});

describe("parseQuery: basics kept from before", () => {
  it("parses words, phrases, OR precedence, groups and exclusions", () => {
    expect(parseQuery("a b OR c")).toEqual({
      type: "or",
      children: [{ type: "and", children: [text("a"), text("b")] }, text("c")],
    });
    expect(parseQuery('"reading list"')).toEqual(text("reading", "list"));
    expect(parseQuery("-(a OR b)")).toEqual({ type: "not", child: { type: "or", children: [text("a"), text("b")] } });
    expect(parseQuery("-or")).toEqual({ type: "not", child: text("or") });
    expect(parseQuery("file:(plan OR roadmap)")).toEqual({
      type: "or",
      children: [
        { type: "file", value: "plan" },
        { type: "file", value: "roadmap" },
      ],
    });
    expect(parseQuery("path:Projects/Nexus.md")).toEqual({ type: "path", value: "Projects/Nexus" });
    // A trailing "/" is kept: it makes path: a folder prefix.
    expect(parseQuery('path:"Projects/"')).toEqual({ type: "path", value: "Projects/" });
    expect(parseQuery("path:Projects/Sub/")).toEqual({ type: "path", value: "Projects/Sub/" });
  });

  it("is lenient with broken input", () => {
    for (const q of ["", "   ", "(", ")", "((", "a - b", "OR", "a OR", '"', "-", "--", "file:", "tag:#", "[", "[]", "/", "//"]) {
      expect(() => parseQuery(q)).not.toThrow();
    }
    expect(parseQuery("a - b")).toEqual({ type: "and", children: [text("a"), text("b")] });
    expect(parseQuery('"unclosed phrase')).toEqual(text("unclosed", "phrase"));
    expect(parseQuery("(a b")).toEqual({ type: "and", children: [text("a"), text("b")] });
    expect(parseQuery("a OR")).toEqual(text("a"));
    expect(parseQuery("file:")).toBeNull();
  });
});

describe("parseQuery: task operators", () => {
  it("reads task:, task-todo: and task-done: with words, phrases and groups", () => {
    expect(parseQuery("task:milk")).toEqual({ type: "task", status: "any", child: text("milk") });
    expect(parseQuery("TASK-TODO:milk")).toEqual({ type: "task", status: "todo", child: text("milk") });
    expect(parseQuery('task-done:"pay rent"')).toEqual({ type: "task", status: "done", child: text("pay", "rent") });
    expect(parseQuery("task:(buy -milk)")).toEqual({
      type: "task",
      status: "any",
      child: { type: "and", children: [text("buy"), { type: "not", child: text("milk") }] },
    });
    expect(parseQuery("task:-milk")).toEqual({ type: "task", status: "any", child: { type: "not", child: text("milk") } });
  });

  it("reads an empty task operator as any task of that status", () => {
    expect(parseQuery("task-todo:")).toEqual({ type: "task", status: "todo", child: null });
    expect(parseQuery("task-done: report")).toEqual({
      type: "and",
      children: [{ type: "task", status: "done", child: null }, text("report")],
    });
    expect(parseQuery("-task:")).toEqual({ type: "not", child: { type: "task", status: "any", child: null } });
  });
});

describe("parseQuery: section:, content:, match-case:, ignore-case:", () => {
  it("reads section: like line:", () => {
    expect(parseQuery("section:(apple pear)")).toEqual({
      type: "section",
      child: { type: "and", children: [text("apple"), text("pear")] },
    });
    expect(parseQuery("section:-x")).toEqual({ type: "section", child: { type: "not", child: text("x") } });
  });

  it("marks content: words as body-only", () => {
    expect(parseQuery("content:walrus")).toEqual({ type: "text", words: ["walrus"], field: "content" });
    expect(parseQuery('content:"a b"')).toEqual({ type: "text", words: ["a", "b"], field: "content" });
    expect(parseQuery("content:-walrus")).toEqual({ type: "not", child: { type: "text", words: ["walrus"], field: "content" } });
    expect(parseQuery("content:(a OR b)")).toEqual({
      type: "or",
      children: [
        { type: "text", words: ["a"], field: "content" },
        { type: "text", words: ["b"], field: "content" },
      ],
    });
  });

  it("keeps case in match-case: and drops it in ignore-case:", () => {
    expect(parseQuery("match-case:Apple")).toEqual({ type: "text", words: ["Apple"], caseSensitive: true });
    expect(parseQuery("ignore-case:Apple")).toEqual(text("Apple"));
    expect(parseQuery("-match-case:Apple")).toEqual({ type: "not", child: { type: "text", words: ["Apple"], caseSensitive: true } });
    expect(parseQuery("match-case:-Apple")).toEqual(parseQuery("-match-case:Apple"));
  });
});

describe("parseQuery: properties", () => {
  it("reads existence, values, quotes, groups and negation", () => {
    expect(parseQuery("[status]")).toEqual({ type: "prop", name: "status" });
    expect(parseQuery("[status:done]")).toEqual({ type: "prop", name: "status", value: "done" });
    expect(parseQuery("[ status : done ]")).toEqual({ type: "prop", name: "status", value: "done" });
    expect(parseQuery('[status:"in progress"]')).toEqual({ type: "prop", name: "status", value: "in progress" });
    expect(parseQuery('[title:"a ] b"]')).toEqual({ type: "prop", name: "title", value: "a ] b" });
    expect(parseQuery("[due date:2026]")).toEqual({ type: "prop", name: "due date", value: "2026" });
    expect(parseQuery("[tags:#work]")).toEqual({ type: "prop", name: "tags", value: "work" });
    expect(parseQuery("[status:(a OR b)]")).toEqual({
      type: "or",
      children: [
        { type: "prop", name: "status", value: "a" },
        { type: "prop", name: "status", value: "b" },
      ],
    });
    expect(parseQuery('[status:(-"a b" c)]')).toEqual({
      type: "and",
      children: [
        { type: "not", child: { type: "prop", name: "status", value: "a b" } },
        { type: "prop", name: "status", value: "c" },
      ],
    });
    expect(parseQuery("-[status:x]")).toEqual({ type: "not", child: { type: "prop", name: "status", value: "x" } });
    expect(parseQuery("[status:]")).toEqual({ type: "prop", name: "status" });
  });

  it("reads wikilinks, empty brackets and bad names as text", () => {
    expect(parseQuery("[[Roadmap]]")).toEqual(text("Roadmap"));
    expect(parseQuery("[]")).toBeNull();
    expect(parseQuery("[ ]")).toBeNull();
    expect(parseQuery('["x":y]')).toEqual(text("x", "y"));
    expect(parseQuery("[status")).toEqual({ type: "prop", name: "status" });
    // Inside another operator a property is plain text.
    expect(parseQuery("line:([status:x])")).toEqual({ type: "line", child: text("status", "x") });
  });
});

describe("parseQuery: regex", () => {
  it("reads /regex/ terms, case-sensitive under match-case:", () => {
    expect(parseQuery("/jira-[0-9]+/")).toEqual({ type: "regex", source: "jira-[0-9]+" });
    expect(parseQuery("/a b/")).toEqual({ type: "regex", source: "a b" });
    expect(parseQuery(String.raw`/a\/b/`)).toEqual({ type: "regex", source: String.raw`a\/b` });
    expect(parseQuery("match-case:/Foo/")).toEqual({ type: "regex", source: "Foo", caseSensitive: true });
    expect(parseQuery("match-case:(/Foo/ bar)")).toEqual({
      type: "and",
      children: [
        { type: "regex", source: "Foo", caseSensitive: true },
        { type: "text", words: ["bar"], caseSensitive: true },
      ],
    });
    expect(parseQuery("-/draft/")).toEqual({ type: "not", child: { type: "regex", source: "draft" } });
    expect(parseQuery("(/x/)")).toEqual({ type: "regex", source: "x" });
  });

  it("reads slashes that do not form a regex as text", () => {
    expect(parseQuery("/usr/bin")).toEqual(text("usr", "bin"));
    expect(parseQuery("/unclosed")).toEqual(text("unclosed"));
    expect(parseQuery("//")).toBeNull();
    expect(parseQuery("a/b")).toEqual(text("a", "b"));
    // Not a regex inside line: (operators do not nest).
    expect(parseQuery("line:/x/")).toEqual({ type: "line", child: text("x") });
  });

  it("keeps an over-long regex in the AST (the search refuses it with a 400)", () => {
    const long = "a".repeat(150);
    expect(parseQuery(`/${long}/`)).toEqual({ type: "regex", source: long });
  });
});

describe("parseQuery: malicious and oversized input", () => {
  it("reduces words to tsquery-safe characters", () => {
    expect(toWords("a&b|c!d<->e:*f'g\\h(i)")).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
    expect(toWords("--x__")).toEqual(["x"]);
    expect(toWords("e-mail snake_case")).toEqual(["e-mail", "snake_case"]);
    const q = parseQuery("'; drop table note; -- a:* & !b");
    const words = positiveTexts(q).flatMap((t) => t.words);
    for (const w of words) expect(w).toMatch(/^[\p{L}\p{M}\p{N}_-]+$/u);
  });

  it("caps terms, nesting and length", () => {
    const many = Array.from({ length: 100 }, (_, i) => `w${i}`).join(" ");
    const ast = parseQuery(many)!;
    expect(ast.type === "and" && ast.children.length).toBeLessThanOrEqual(MAX_TERMS);
    expect(() => parseQuery("(".repeat(500) + "a" + ")".repeat(500))).not.toThrow();
    expect(parseQuery("(".repeat(50) + "a")).toEqual(text("a"));
    // Past MAX_QUERY_LENGTH (200) the query is cut.
    expect(termsOf(parseQuery(`${"x".repeat(199)} tail`))).toEqual(["x".repeat(199)]);
    const props = Array.from({ length: 100 }, (_, i) => `[p:${i}]`).join(" ");
    const pAst = parseQuery(props)!;
    expect(pAst.type === "and" && pAst.children.length).toBeLessThanOrEqual(MAX_TERMS);
  });

  it("strips control characters and lone surrogates", () => {
    expect(parseQuery("a\u0000b")).toEqual({ type: "and", children: [text("a"), text("b")] });
    expect(parseQuery("\ud800x")).toEqual(text("x"));
  });
});

describe("AST helpers", () => {
  it("lists positive terms, phrases lowercased, without negated ones", () => {
    expect(termsOf(parseQuery('Foo "Bar Baz" -qux line:(alpha -beta) task:milk content:Walrus #tag [p:v]'))).toEqual([
      "foo",
      "bar baz",
      "alpha",
      "milk",
      "walrus",
    ]);
    expect(termsOf(parseQuery("tag:x"))).toEqual([]);
    expect(termsOf(null)).toEqual([]);
    expect(termsOf(parseQuery("a a A"))).toEqual(["a"]);
  });

  it("collects regexes, all of them for validation and positive ones for snippets", () => {
    const ast = parseQuery("/a/ -/b/ match-case:/C/");
    expect(regexesOf(ast).map((r) => r.source)).toEqual(["a", "b", "C"]);
    expect(positiveRegexes(ast)).toEqual([
      { source: "a", caseSensitive: false },
      { source: "C", caseSensitive: true },
    ]);
  });
});

describe("needsLineScan", () => {
  const scan = (q: string) => needsLineScan(parseQuery(q)!);
  it("is true only for line:/task:/section: terms with no word the index can require", () => {
    expect(scan("line:-draft")).toBe(true);
    expect(scan("line:(-a -b)")).toBe(true);
    expect(scan("roadmap line:-draft")).toBe(true);
    expect(scan("-line:(a OR -b)")).toBe(true);
    expect(scan("line:(mix -flour)")).toBe(false);
    expect(scan('line:"brown fox"')).toBe(false);
    expect(scan("-draft tag:x")).toBe(false);
    expect(scan("task-todo:")).toBe(true);
    expect(scan("task:milk")).toBe(false);
    expect(scan("section:-x")).toBe(true);
    expect(scan("section:x")).toBe(false);
  });
});

describe("parseSearchOptions", () => {
  it("defaults and clamps", () => {
    expect(parseSearchOptions({})).toEqual({ sort: "relevance", offset: 0, limit: 50 });
    expect(parseSearchOptions({ sort: "name", offset: "20", limit: "10" })).toEqual({ sort: "name", offset: 20, limit: 10 });
    expect(parseSearchOptions({ sort: "NAME", offset: "-1", limit: "0" })).toEqual({ sort: "relevance", offset: 0, limit: 1 });
    expect(parseSearchOptions({ offset: "1000", limit: "999" })).toEqual({ sort: "relevance", offset: 1000, limit: 100 });
    expect(parseSearchOptions({ offset: "1e3", limit: "abc" })).toEqual({ sort: "relevance", offset: 0, limit: 50 });
    for (const sort of ["relevance", "modified", "created", "name"]) expect(parseSearchOptions({ sort }).sort).toBe(sort);
  });

  it("refuses an offset past MAX_SEARCH_OFFSET with a 400 instead of serving the page at 1000", () => {
    for (const offset of ["1001", "1050", "99999999999999999999"]) {
      const err = (() => {
        try {
          return parseSearchOptions({ offset });
        } catch (e) {
          return e;
        }
      })();
      expect(err).toBeInstanceOf(HttpError);
      expect(err).toMatchObject({ status: 400 });
    }
  });
});

describe("positiveTextSpans / correctQuery (typo fallback rewrites)", () => {
  const spans = (q: string) => positiveTextSpans(parseQuery(q)).map(([a, b]) => q.slice(a, b));
  const fix = (q: string, from: string, to: string) => correctQuery(q, positiveTextSpans(parseQuery(q)), new Map([[from, to]]));

  it("covers only positive text terms, not operator values, excluded words or match-case:", () => {
    expect(spans("path:tomatos tomatos")).toEqual(["tomatos"]);
    expect(spans('alpha "beta gamma" -delta content:eps match-case:Zeta')).toEqual(["alpha", "beta gamma", "eps"]);
    expect(spans("file:x tag:y [p:z] line:(a -b) task:c /re/")).toEqual(["a", "c"]);
    expect(spans("a OR (b -(c d))")).toEqual(["a", "b"]);
  });

  it("rewrites the misspelt word only where the parser read it as a positive word", () => {
    expect(fix("path:tomatos tomatos", "tomatos", "tomatoes")).toBe("path:tomatos tomatoes");
    expect(fix("tag:tomatos [veg:tomatos] -tomatos file:tomatos Tomatos", "tomatos", "tomatoes")).toBe(
      "tag:tomatos [veg:tomatos] -tomatos file:tomatos tomatoes",
    );
    expect(fix('"red tomatos" line:(tomatos)', "tomatos", "tomatoes")).toBe('"red tomatoes" line:(tomatoes)');
  });
});

describe("markFolded", () => {
  // Shown with << >> for readability; the real marks are U+0002 / U+0003.
  const marked = (text: string, words: string[]) => markFolded(text, words).split(MARK_START).join("<<").split(MARK_STOP).join(">>");
  it("uses the control-character marks", () => {
    expect(markFolded("abc", ["b"])).toBe(`a${MARK_START}b${MARK_STOP}c`);
    expect([MARK_START, MARK_STOP]).toEqual(["\u0002", "\u0003"]);
  });
  it("marks occurrences case- and accent-insensitively without changing the text", () => {
    expect(marked("my Notebook and NOTEBOOKS", ["book"])).toBe("my Note<<book>> and NOTE<<BOOK>>S");
    expect(marked("un Café crème", ["cafe"])).toBe("un <<Café>> crème");
    expect(marked("nothing", ["zzz"])).toBe("nothing");
    expect(marked("aaaa", ["aa"])).toBe("<<aa>><<aa>>");
    expect(marked("x.*y", [".*"])).toBe("x<<.*>>y");
  });
});

describe("typoPieces", () => {
  it("splits a word so one piece survives one edit (two from 9 characters)", () => {
    expect(typoPieces("cat")).toEqual(["cat"]);
    expect(typoPieces("thier")).toEqual(["thi", "ier"]);
    expect(typoPieces("roadmpa")).toEqual(["road", "mpa"]);
    expect(typoPieces("refrigrator")).toEqual(["refr", "igr", "ator"]);
    for (const w of ["roadmpa", "refrigrator", "smörgåsbord"]) {
      expect(typoPieces(w).join("")).toBe(w);
      expect(typoPieces(w).every((p) => Array.from(p).length >= 3)).toBe(true);
    }
  });
});
