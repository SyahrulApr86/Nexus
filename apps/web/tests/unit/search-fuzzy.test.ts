import { describe, expect, it } from "vitest";
import { prepare, prepareNotes, rankNotes, score, tokenize, withinOneEdit } from "@/components/workspace/search/fuzzy";
import { findFirstMatch, fold } from "@/components/workspace/search/fold";

/* Quick switcher scoring (src/components/workspace/search/fuzzy.ts) and the shared folding. */

const s = (q: string, text: string) => score(tokenize(q), prepare(text));
const note = (name: string, path = name, updatedAt = "2026-01-01T00:00:00Z", id = path) => ({ id, name, path, updatedAt });
const names = (r: { note: { name: string } }[]) => r.map((x) => x.note.name);

describe("fold", () => {
  it("drops accents and case", () => {
    expect(fold("Café Crème")).toBe("cafe creme");
    expect(fold("İstanbul")).toBe("istanbul");
  });
});

describe("findFirstMatch", () => {
  it("finds the earliest of several terms, accent- and case-insensitive, in original offsets", () => {
    const text = "Notes about the CAFÉ and a cafe";
    expect(findFirstMatch(text, ["cafe"])).toEqual({ from: 16, to: 20 });
    expect(findFirstMatch("one two three", ["three", "two"])).toEqual({ from: 4, to: 7 });
  });
  it("maps through decomposed accents", () => {
    const text = "café au lait"; // e + combining acute
    const m = findFirstMatch(text, ["CAFÉ"]);
    expect(m && text.slice(m.from, m.to)).toBe("café");
  });
  it("returns null for blank terms or no match", () => {
    expect(findFirstMatch("abc", [" ", ""])).toBeNull();
    expect(findFirstMatch("abc", ["zzz"])).toBeNull();
  });
});

describe("withinOneEdit", () => {
  it.each([
    ["meeting", "meeting", true],
    ["meeting", "meating", true], // substitution
    ["meeting", "meetng", true], // deletion
    ["meeting", "meeeting", true], // insertion
    ["meeting", "meetnig", true], // adjacent swap
    ["meeting", "mteeing", false],
    ["meeting", "meet", false],
  ])("%s vs %s", (a, b, ok) => expect(withinOneEdit(a, b)).toBe(ok));
});

describe("score", () => {
  it("prefers a prefix over a word start over a mid-word substring over a subsequence", () => {
    const prefix = s("plan", "Planning notes")!;
    const word = s("plan", "Sprint planning")!;
    const mid = s("plan", "Airplane facts")!;
    const subseq = s("pln", "Planning notes")!;
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(subseq);
  });
  it("rewards consecutive and word-boundary characters in a subsequence", () => {
    expect(s("mn", "Meeting Notes")!).toBeGreaterThan(s("mn", "Lemon tree")!);
    expect(s("prjal", "Project Alpha")).not.toBeNull();
  });
  it("matches across accents", () => {
    expect(s("cafe", "Café menu")).not.toBeNull();
    expect(s("café", "Cafe menu")).not.toBeNull();
  });
  it("tolerates one typo in tokens of four or more characters only", () => {
    expect(s("meetnig", "Meeting notes")).not.toBeNull();
    expect(s("jurnal", "Journal 2026")).not.toBeNull();
    expect(s("xbc", "abc")).toBeNull(); // too short for typo tolerance
    expect(s("qwerty", "Meeting notes")).toBeNull();
  });
  it("needs every token", () => {
    expect(s("alpha beta", "Alpha plan")).toBeNull();
    expect(s("alpha plan", "Alpha plan")).not.toBeNull();
  });
  it("puts an exact name first", () => {
    expect(s("todo", "Todo")!).toBeGreaterThan(s("todo", "Todo list")!);
  });
});

describe("rankNotes", () => {
  const notes = prepareNotes([
    note("Sprint planning", "Work/Sprint planning", "2026-03-01T00:00:00Z"),
    note("Planning", "Planning", "2026-01-01T00:00:00Z"),
    note("Airplane", "Travel/Airplane", "2026-05-01T00:00:00Z"),
    note("Budget", "Planning/Budget", "2026-02-01T00:00:00Z"),
  ]);

  it("ranks name matches by quality, then path-only matches", () => {
    expect(names(rankNotes(notes, "plan"))).toEqual(["Planning", "Sprint planning", "Airplane", "Budget"]);
  });
  it("boosts recently opened notes", () => {
    const boosted = names(rankNotes(notes, "plan", ["Travel/Airplane"]));
    expect(boosted.indexOf("Airplane")).toBeLessThan(boosted.indexOf("Sprint planning"));
  });
  it("an empty query lists recent notes first, then the most recently edited", () => {
    expect(names(rankNotes(notes, "", ["Planning/Budget"]))).toEqual(["Budget", "Airplane", "Sprint planning", "Planning"]);
  });
  it("respects the limit", () => {
    expect(rankNotes(notes, "", [], 2)).toHaveLength(2);
  });

  it("ranks 10k notes fast enough for every keystroke", () => {
    const words = ["alpha", "beta", "gamma", "delta", "meeting", "notes", "plan", "journal", "café", "project", "review", "draft"];
    const many = Array.from({ length: 10_000 }, (_, i) => {
      const name = `${words[i % 12]} ${words[(i * 7) % 12]} ${i}`;
      return note(name, `Folder ${i % 40}/Sub ${i % 7}/${name}`, new Date(1_700_000_000_000 + i * 1000).toISOString(), `id-${i}`);
    });
    const t0 = performance.now();
    const prepared = prepareNotes(many);
    const tPrep = performance.now() - t0;
    const queries = ["m", "me", "mee", "meet", "meeti", "meetnig", "proj rev", "cafe", "zzzz", "f12 alp"];
    const t1 = performance.now();
    for (const q of queries) rankNotes(prepared, q, ["id-1", "id-2"]);
    const perQuery = (performance.now() - t1) / queries.length;
    console.log(`fuzzy bench: prepare 10k = ${tPrep.toFixed(1)}ms, rank = ${perQuery.toFixed(1)}ms/query`);
    expect(rankNotes(prepared, "meetnig").length).toBeGreaterThan(0);
    // Generous bounds for slow CI machines; locally this is a few tens of ms.
    expect(perQuery).toBeLessThan(150);
    expect(tPrep).toBeLessThan(1500);
  });
});
