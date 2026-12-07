/*
 * @nexus/core code paths whose regexes use lookbehind and Unicode property escapes, run on the
 * device. scripts/check-hermes.mjs compiles the same checks with hermesc on CI; this runs them.
 */
import { extractTags, extractWikiLinks } from "@nexus/core/links";
import { extractHeadings } from "@nexus/core/markdown";
import { normalizeQuery, parseQuery, toWords } from "@nexus/core/search-query";

const checks: [string, () => unknown, unknown][] = [
  ["wikilinks", () => extractWikiLinks("see [[Café ü|alias]]").map((l) => l.target), ["Café ü"]],
  ["unicode tags", () => extractTags("#résumé and #日本 #a/b"), ["résumé", "日本", "a/b"]],
  ["heading lookbehind", () => extractHeadings("## Title ##").map((h) => h.text), ["Title"]],
  ["query words", () => toWords("naïve—café, x_y"), ["naïve", "café", "x_y"]],
  ["query tag", () => parseQuery("#ñandú") !== null, true],
  ["control chars", () => normalizeQuery("a\u0000b"), "a b"],
];

/** Runs on the device's JS engine (Hermes in a native build): one line per check. */
export function runCoreSelfCheck(): { name: string; ok: boolean; got: string }[] {
  return checks.map(([name, run, want]) => {
    let got: unknown;
    try {
      got = run();
    } catch (e) {
      got = `threw ${String(e)}`;
    }
    return { name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got) };
  });
}
