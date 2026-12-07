import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { note } from "@/db/schema";
import { createNote } from "@/lib/notes";
import { MARK_START, MARK_STOP, search, type SearchOptions } from "@/lib/search";
import { HttpError } from "@/lib/session";
import { describeDb, useVaults } from "./fixtures";

describeDb("vault search (src/lib/search.ts)", () => {
  const v = useVaults();
  const names = async (q: string) => (await search(v.a, q)).hits.map((r) => r.name).sort();
  const ordered = async (q: string, opts?: SearchOptions) => (await search(v.a, q, opts)).hits.map((r) => r.name);
  const m = (word: string) => `${MARK_START}${word}${MARK_STOP}`;
  const touch = (id: string, updatedAt: Date) => db.update(note).set({ updatedAt }).where(eq(note.id, id));

  describe("result shape", () => {
    it("returns hits with snippets, matchCount and updatedAt, plus terms and paging flags", async () => {
      await createNote(v.a, "Garden", "Water the tomatoes.\n\nThe tomatoes need sun. More tomatoes later.");
      const r = await search(v.a, "tomatoes");
      expect(r).toMatchObject({ hasMore: false, suggestion: null, fuzzy: false, terms: ["tomatoes"] });
      expect(r.hits).toHaveLength(1);
      const [h] = r.hits;
      expect(h.snippet).toContain(m("tomatoes"));
      expect(h.snippets[0]).toBe(h.snippet);
      expect(h.snippets.length).toBeGreaterThanOrEqual(1);
      expect(h.snippets.length).toBeLessThanOrEqual(3);
      expect(h.matchCount).toBe(3);
      expect(new Date(h.updatedAt).toISOString()).toBe(h.updatedAt);
    });

    it("has empty snippets and terms without text terms", async () => {
      await createNote(v.a, "Tagged", "x #work");
      const r = await search(v.a, "tag:work");
      expect(r.terms).toEqual([]);
      expect(r.hits[0]).toMatchObject({ snippet: "", snippets: [], matchCount: 0 });
      expect((await search(v.a, "")).hits.map((h) => h.name)).toEqual(["Tagged"]);
    });

    it("marks matches with U+0002/U+0003 and strips those characters from the content first", async () => {
      await createNote(v.a, "Markers", `odd \u0002fake\u0003 marker and a \uE000 separator around zebra`);
      const [h] = (await search(v.a, "zebra")).hits;
      expect(h.snippet).toContain(m("zebra"));
      expect(h.snippet).toContain("fake marker");
      expect(h.snippets).toHaveLength(1);
      expect(h.snippet.split(MARK_START)).toHaveLength(2);
      expect(h.snippet).not.toContain("<<");
    });

    it("lists phrases as one term and leaves negated words out", async () => {
      await createNote(v.a, "Doc", "reading list for later");
      expect((await search(v.a, '"Reading List" -draft OR Later')).terms).toEqual(["reading list", "later"]);
    });
  });

  describe("words: accents, stemming and infix", () => {
    it("matches accent-insensitively in both directions", async () => {
      await createNote(v.a, "Paris", "Un café crème à la gare");
      await createNote(v.a, "Resume", "My résumé is ready");
      expect(await names("cafe")).toEqual(["Paris"]);
      expect(await names("CAFÉ creme")).toEqual(["Paris"]);
      expect(await names("resume")).toEqual(["Resume"]);
      expect((await search(v.a, "cafe")).hits[0].snippet).toContain(m("café"));
    });

    it("stems English and Indonesian, ranked below exact matches", async () => {
      await createNote(v.a, "Runner", "He runs every morning");
      await createNote(v.a, "Running", "running shoes");
      await createNote(v.a, "Makan", "kami makan siang");
      await createNote(v.a, "Studies", "two studies were done");
      expect(await ordered("running")).toEqual(["Running", "Runner"]);
      expect(await names("makanan")).toEqual(["Makan"]);
      expect(await names("study")).toEqual(["Studies"]);
      const stem = (await search(v.a, "makanan")).hits[0];
      expect(stem.snippet).toContain(m("makan"));
    });

    it("finds a word of 3+ characters inside other words, ranked below prefix matches", async () => {
      await createNote(v.a, "Bookshelf", "a list of books");
      await createNote(v.a, "Notes", "my notebook is full");
      await createNote(v.a, "Short", "ab inside cab");
      expect(await ordered("book")).toEqual(["Bookshelf", "Notes"]);
      const infix = (await search(v.a, "book")).hits[1];
      expect(infix.snippet).toContain(`note${m("book")}`);
      // Two characters: prefix only.
      expect(await names("ab")).toEqual(["Short"]);
      expect(await names("cab")).toEqual(["Short"]);
    });

    it("excludes with the prefix match only", async () => {
      await createNote(v.a, "Art", "art history");
      await createNote(v.a, "Start", "start here");
      expect(await names("art")).toEqual(["Art", "Start"]);
      expect(await names("-art")).toEqual(["Start"]);
    });
  });

  describe("typo tolerance", () => {
    it("falls back to the closest vault word and suggests the corrected query", async () => {
      await createNote(v.a, "Kitchen", "The refrigerator is empty");
      await createNote(v.a, "Other", "nothing here");
      const r = await search(v.a, "refrigrator");
      expect(r.fuzzy).toBe(true);
      expect(r.suggestion).toBe("refrigerator");
      expect(r.hits.map((h) => h.name)).toEqual(["Kitchen"]);
      expect(r.terms).toEqual(["refrigerator"]);
    });

    it("keeps the rest of the query when correcting one word", async () => {
      await createNote(v.a, "Plan", "quarterly roadmap #work");
      const r = await search(v.a, "roadmpa tag:work");
      expect(r.suggestion).toBe("roadmap tag:work");
      expect(r.hits.map((h) => h.name)).toEqual(["Plan"]);
    });

    it("corrects two edits in a long word and a typo in a short one", async () => {
      await createNote(v.a, "Kitchen", "The refrigerator is empty");
      await createNote(v.a, "Pets", "the kitten sleeps");
      expect((await search(v.a, "refrigeraotr")).suggestion).toBe("refrigerator");
      expect((await search(v.a, "kittne")).suggestion).toBe("kitten");
    });

    it("does not correct words that exist and suggests nothing for gibberish", async () => {
      await createNote(v.a, "Cat", "cat");
      await createNote(v.a, "Car", "car car");
      const exists = await search(v.a, "cat");
      expect(exists).toMatchObject({ suggestion: null, fuzzy: false });
      const none = await search(v.a, "qqqzzzxxx");
      expect(none).toMatchObject({ hits: [], suggestion: null, fuzzy: false });
    });

    it("corrects only the positive word, not the same word in an operator value", async () => {
      // Rewriting path:gardn as well would find nothing and lose the suggestion.
      await createNote(v.a, "Gardn/Plot", "the vegetable garden");
      const r = await search(v.a, "path:gardn gardn");
      expect(r).toMatchObject({ suggestion: "path:gardn garden", fuzzy: true });
      expect(r.hits.map((h) => h.name)).toEqual(["Plot"]);
    });

    it("suggests a spelling with more hits when the strict query found very little", async () => {
      await createNote(v.a, "Typo", "the recieve button");
      for (const n of ["One", "Two", "Three"]) await createNote(v.a, n, "please receive this");
      const r = await search(v.a, "receve");
      // "receve" is in no note: fuzzy results for the best correction.
      expect(r.fuzzy).toBe(true);
      expect(r.hits.length).toBeGreaterThan(0);
    });
  });

  describe("ranking", () => {
    it("orders name > heading > tag/property > body", async () => {
      await createNote(v.a, "Body", "zeppelin mentioned in the body");
      await createNote(v.a, "Heading", "intro\n## Zeppelin facts\ntext");
      await createNote(v.a, "Prop", "---\ntopic: zeppelin\n---\ntext");
      await createNote(v.a, "Zeppelin", "about airships");
      expect(await ordered("zeppelin")).toEqual(["Zeppelin", "Heading", "Prop", "Body"]);
    });

    it("boosts an exact name match and breaks ties by recency", async () => {
      const old = await createNote(v.a, "Alpha old", "omega");
      const fresh = await createNote(v.a, "Alpha new", "omega");
      await touch(old.id, new Date("2020-01-01T00:00:00Z"));
      await touch(fresh.id, new Date("2026-01-01T00:00:00Z"));
      expect(await ordered("omega")).toEqual(["Alpha new", "Alpha old"]);
      await createNote(v.a, "omega", "nothing else");
      expect((await ordered("omega"))[0]).toBe("omega");
    });
  });

  describe("ranking per word", () => {
    it("ranks a note whose words match by prefix and by stem above an infix-only match", async () => {
      // "rea" is a prefix of "reading", "runs" a stem of "running"; the other note needs "rea"
      // inside "area". Recency favours the infix note, the tier must not.
      const mixed = await createNote(v.a, "PrefixStem", "reading and running");
      await createNote(v.a, "Infix", "area and runs");
      await touch(mixed.id, new Date(Date.now() - 30 * 86_400_000));
      expect(await ordered("rea runs")).toEqual(["PrefixStem", "Infix"]);
      // With a full page of prefix/stem matches the infix note is still last, on the next page.
      expect((await search(v.a, "rea runs", { limit: 1 })).hits.map((h) => h.name)).toEqual(["PrefixStem"]);
      expect((await search(v.a, "rea runs", { limit: 1, offset: 1 })).hits.map((h) => h.name)).toEqual(["Infix"]);
      // Both the prefix and the stem match are marked.
      const [h] = (await search(v.a, "rea runs")).hits;
      expect(h.snippet).toContain(m("reading"));
      expect(h.snippet).toContain(m("running"));
    });

    it("takes the best branch of an OR, counting a branch only where it holds", async () => {
      // "Stem" holds "runn" as a prefix, but its branch also needs #new, which it lacks: it matches
      // through "runs" (stem, tier 1) only and must not borrow the prefix branch's tier 0.
      const prefix = await createNote(v.a, "Prefix", "runner #new");
      await createNote(v.a, "Stem", "running late");
      await createNote(v.a, "Neither", "runner #old");
      await touch(prefix.id, new Date(Date.now() - 30 * 86_400_000));
      expect(await ordered("(runn tag:new) OR runs")).toEqual(["Prefix", "Stem"]);
    });
  });

  describe("sort and paging", () => {
    it("sorts by modified, created and name", async () => {
      const b = await createNote(v.a, "b note", "pear");
      const a = await createNote(v.a, "A note", "pear");
      const c = await createNote(v.a, "c note", "pear");
      await touch(b.id, new Date("2026-03-01T00:00:00Z"));
      await touch(a.id, new Date("2026-01-01T00:00:00Z"));
      // updatedAt is set explicitly (it would otherwise move to now()).
      await db
        .update(note)
        .set({ createdAt: new Date("2025-01-01T00:00:00Z"), updatedAt: new Date("2026-02-01T00:00:00Z") })
        .where(eq(note.id, c.id));
      expect(await ordered("pear", { sort: "modified" })).toEqual(["b note", "c note", "A note"]);
      expect(await ordered("pear", { sort: "name" })).toEqual(["A note", "b note", "c note"]);
      expect(await ordered("pear", { sort: "created" })).toEqual(["A note", "b note", "c note"]);
      expect(await ordered("", { sort: "modified" })).toEqual(["b note", "c note", "A note"]);
    });

    it("pages with offset/limit and reports hasMore", async () => {
      for (let i = 0; i < 7; i++) await createNote(v.a, `Page ${i}`, "kiwi");
      const p1 = await search(v.a, "kiwi", { sort: "name", limit: 3 });
      const p2 = await search(v.a, "kiwi", { sort: "name", limit: 3, offset: 3 });
      const p3 = await search(v.a, "kiwi", { sort: "name", limit: 3, offset: 6 });
      expect(p1.hits.map((h) => h.name)).toEqual(["Page 0", "Page 1", "Page 2"]);
      expect(p2.hits.map((h) => h.name)).toEqual(["Page 3", "Page 4", "Page 5"]);
      expect(p3.hits.map((h) => h.name)).toEqual(["Page 6"]);
      expect([p1.hasMore, p2.hasMore, p3.hasMore]).toEqual([true, true, false]);
      // Out-of-range values are clamped, not errors.
      expect((await search(v.a, "kiwi", { limit: 0 })).hits).toHaveLength(1);
      expect((await search(v.a, "kiwi", { limit: 1000 })).hits).toHaveLength(7);
      // An offset no page may start at is refused, not clamped to another page.
      expect((await search(v.a, "kiwi", { offset: 99999 }).catch((e) => e)).status).toBe(400);
    });

    it("stops reporting hasMore where the next offset would pass MAX_SEARCH_OFFSET", async () => {
      const rows = Array.from({ length: 1005 }, (_, i) => ({
        vaultId: v.a,
        path: `Bulk/${String(i).padStart(4, "0")}`,
        name: String(i).padStart(4, "0"),
        content: "plum",
      }));
      await db.insert(note).values(rows);
      const before = await search(v.a, "plum", { sort: "name", offset: 990, limit: 10 });
      expect(before).toMatchObject({ hasMore: true, capped: false });
      expect(before.hits).toHaveLength(10);
      const last = await search(v.a, "plum", { sort: "name", offset: 1000, limit: 2 });
      expect(last).toMatchObject({ hasMore: false, capped: true });
      expect(last.hits.map((h) => h.name)).toEqual(["1000", "1001"]);
      // Every hit already shown: neither flag.
      expect(await search(v.a, "plum", { sort: "name", offset: 1000, limit: 10 })).toMatchObject({ hasMore: false, capped: false });
    });

    it("pages by relevance with infix-only matches after every prefix and stem match", async () => {
      // A full page of prefix matches is answered without the infix level; the infix-only note
      // must still turn up on the page where it belongs.
      for (const n of ["B1", "B2", "B3"]) await createNote(v.a, n, "a book here");
      await createNote(v.a, "Infix", "my notebook");
      await createNote(v.a, "Booking", "booking it");
      const all = await ordered("book");
      expect(all.slice(0, 4).sort()).toEqual(["B1", "B2", "B3", "Booking"]);
      expect(all[4]).toBe("Infix");
      const p1 = await search(v.a, "book", { limit: 2 });
      const p2 = await search(v.a, "book", { limit: 2, offset: 2 });
      const p3 = await search(v.a, "book", { limit: 2, offset: 4 });
      expect([...p1.hits, ...p2.hits, ...p3.hits].map((h) => h.name)).toEqual(all);
      expect([p1.hasMore, p2.hasMore, p3.hasMore]).toEqual([true, true, false]);
      // Same with an exclusion and with OR between words.
      expect(await names("book -booking")).toEqual(["B1", "B2", "B3", "Infix"]);
      expect((await search(v.a, "book OR zzz", { limit: 4 })).hasMore).toBe(true);
      expect((await ordered("book OR zzz")).at(-1)).toBe("Infix");
    });

    it("re-checks a query the indexes only narrow (OR with exclusions, line:)", async () => {
      await createNote(v.a, "L1", "launch day");
      await createNote(v.a, "R1", "release notes");
      await createNote(v.a, "R2", "release draft");
      await createNote(v.a, "Neither", "nothing");
      expect(await names("launch OR release -draft")).toEqual(["L1", "R1"]);
      expect(await names("(launch OR release) -draft")).toEqual(["L1", "R1"]);
      expect(await names("release line:(-draft)")).toEqual(["R1"]);
    });
  });

  describe("properties", () => {
    it("matches existence, values, arrays, quotes, groups and negation", async () => {
      await createNote(v.a, "P1", "---\nstatus: In Progress\ntags: [alpha, Beta]\nrating: 5\n---\nx");
      await createNote(v.a, "P2", "---\nstatus: done\naliases:\n  - Café Notes\n---\ny");
      await createNote(v.a, "P3", "no frontmatter");
      expect(await names("[status]")).toEqual(["P1", "P2"]);
      expect(await names("[STATUS]")).toEqual(["P1", "P2"]);
      expect(await names("[status:done]")).toEqual(["P2"]);
      expect(await names("[status:progress]")).toEqual(["P1"]);
      expect(await names('[status:"in progress"]')).toEqual(["P1"]);
      expect(await names("[tags:beta]")).toEqual(["P1"]);
      expect(await names("[tags:#alpha]")).toEqual(["P1"]);
      expect(await names("[aliases:cafe]")).toEqual(["P2"]);
      expect(await names("[rating:5]")).toEqual(["P1"]);
      expect(await names("[status:(done OR progress)]")).toEqual(["P1", "P2"]);
      expect(await names("-[status:done]")).toEqual(["P1", "P3"]);
      expect(await names("-[status]")).toEqual(["P3"]);
      expect(await names("[missing]")).toEqual([]);
    });
  });

  describe("tasks", () => {
    it("matches task lines by status", async () => {
      await createNote(v.a, "Todo", "- [ ] buy milk\n- [x] pay rent");
      await createNote(v.a, "Done", "* [X] buy milk\n1. [ ] call mom");
      await createNote(v.a, "Prose", "buy milk at the store");
      expect(await names("task:milk")).toEqual(["Done", "Todo"]);
      expect(await names("task-todo:milk")).toEqual(["Todo"]);
      expect(await names("task-done:milk")).toEqual(["Done"]);
      expect(await names("task-todo:mom")).toEqual(["Done"]);
      expect(await names("task:(buy milk)")).toEqual(["Done", "Todo"]);
      expect(await names("task:(milk rent)")).toEqual([]);
      expect(await names("task-done:")).toEqual(["Done", "Todo"]);
      expect(await names("task-todo:")).toEqual(["Done", "Todo"]);
      // The checkbox itself is not a word: task-done:x is not "any done task".
      expect(await names("task-done:x")).toEqual([]);
    });
  });

  describe("section:", () => {
    it("requires the terms in one heading section", async () => {
      await createNote(v.a, "Same", "# Fruit\napple and pear\n# Veg\ncarrot");
      await createNote(v.a, "Split", "# Fruit\napple\n## More\npear");
      expect(await names("section:(apple pear)")).toEqual(["Same"]);
      expect(await names("apple pear")).toEqual(["Same", "Split"]);
      expect(await names("section:(fruit carrot)")).toEqual([]);
      expect(await names("section:(veg carrot)")).toEqual(["Same"]);
    });
  });

  describe("content:", () => {
    it("searches the body only", async () => {
      await createNote(v.a, "Walrus", "about seals");
      await createNote(v.a, "Zoo", "the walrus pool");
      expect(await names("walrus")).toEqual(["Walrus", "Zoo"]);
      expect(await names("content:walrus")).toEqual(["Zoo"]);
      expect(await names("content:-walrus")).toEqual(["Walrus"]);
      expect(await names('content:"walrus pool"')).toEqual(["Zoo"]);
    });
  });

  describe("match-case:", () => {
    it("matches case-sensitively, ignore-case: is the default", async () => {
      await createNote(v.a, "Upper", "Apple Inc released");
      await createNote(v.a, "Lower", "an apple a day");
      expect(await names("match-case:Apple")).toEqual(["Upper"]);
      expect(await names("match-case:apple")).toEqual(["Lower"]);
      expect(await names("ignore-case:APPLE")).toEqual(["Lower", "Upper"]);
      expect(await names("-match-case:Apple apple")).toEqual(["Lower"]);
    });
  });

  describe("regex", () => {
    it("matches a POSIX regex case-insensitively, match-case: makes it sensitive", async () => {
      await createNote(v.a, "Ticket", "see JIRA-1234 now");
      await createNote(v.a, "Lower", "jira-99");
      await createNote(v.a, "Other", "nothing");
      expect(await names("/jira-[0-9]+/")).toEqual(["Lower", "Ticket"]);
      expect(await names("match-case:/JIRA-[0-9]{4}/")).toEqual(["Ticket"]);
      expect(await names("-/jira/")).toEqual(["Other"]);
      const hit = (await search(v.a, "/jira-[0-9]{4}/")).hits[0];
      expect(hit.snippet).toContain(m("JIRA-1234"));
      expect(hit.matchCount).toBe(1);
    });

    it("marks nothing for a regex that can match empty text and does not count every position", async () => {
      await createNote(v.a, "Xs", "axxb and more words here");
      for (const q of ["/x*/", "/a?/"]) {
        const [h] = (await search(v.a, q)).hits;
        expect(h.snippet).not.toContain(MARK_START);
        expect(h.snippet).toContain("axxb");
        expect(h.matchCount).toBe(0);
      }
      // A regex that needs at least one character is still marked and counted per match.
      const [h] = (await search(v.a, "/x+/")).hits;
      expect(h.snippet).toContain(`a${m("xx")}b`);
      expect(h.matchCount).toBe(1);
    });

    it("refuses an invalid or over-long regex with a 400", async () => {
      await createNote(v.a, "Any", "text");
      const err = await search(v.a, "/(unclosed/").catch((e) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect(err.status).toBe(400);
      expect(err.message).toMatch(/regular expression/i);
      const long = await search(v.a, `/${"a".repeat(101)}/`).catch((e) => e);
      expect(long).toBeInstanceOf(HttpError);
      expect(long.status).toBe(400);
      // A regex that matches no note is still validated.
      expect((await search(v.a, "/a{2,1}/").catch((e) => e)).status).toBe(400);
    });

    it("stops a slow regex with a 503", async () => {
      // Back-references make Postgres backtrack; the 5 s statement timeout ends it.
      await createNote(v.a, "Slow", `${"a".repeat(2001)}z`);
      const started = Date.now();
      const err = await search(v.a, String.raw`/(a*)(a*)(a*)\1\2\3z/`).catch((e) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect(err.status).toBe(503);
      expect(err.message).toMatch(/regex/);
      expect(Date.now() - started).toBeLessThan(15_000);
    });
  });

  describe("security", () => {
    it("treats SQL, tsquery and LIKE syntax in the query as plain text", async () => {
      await createNote(v.a, "Safe", "100% sure_thing");
      for (const q of [
        "'; drop table note; --",
        "a & b | !c <-> d:*",
        "file:%",
        "path:_",
        "[x'); select 1; --]",
        "[status:%]",
        "match-case:'a",
        "task:(' or 1=1)",
        "section:\\",
        "))) OR ((( ",
        "\u0000\u0001",
      ]) {
        await expect(search(v.a, q)).resolves.toBeTruthy();
      }
      expect(await names("file:%")).toEqual([]);
      expect(await names("100")).toEqual(["Safe"]);
      expect(await db.$count(note)).toBeGreaterThan(0);
    });
  });

  describe("vault isolation", () => {
    it("never returns, suggests or counts another vault's notes", async () => {
      await createNote(v.b, "Secret", "confidential xylophone");
      await createNote(v.a, "Mine", "something else");
      expect((await search(v.a, "xylophone")).hits).toEqual([]);
      const fuzzy = await search(v.a, "xylophon");
      expect(fuzzy).toMatchObject({ hits: [], suggestion: null });
      expect((await search(v.a, "[status]")).hits).toEqual([]);
      expect((await search(v.b, "xylophone")).hits.map((h) => h.name)).toEqual(["Secret"]);
    });
  });

  describe("bare #tag (contract R6)", () => {
    it("returns the same notes as tag:", async () => {
      await createNote(v.a, "Standup", "Notes from today #work/meetings");
      await createNote(v.a, "Plan", "Roadmap #work");
      await createNote(v.a, "Hashless", "the word work alone");
      await createNote(v.a, "Shopping", "Milk #home");
      expect(await names("#work")).toEqual(["Plan", "Standup"]);
      expect(await names("#work")).toEqual(await names("tag:work"));
      expect(await names("#WORK/meetings")).toEqual(["Standup"]);
      expect(await names("-#work")).toEqual(await names("-tag:work"));
      expect(await names("roadmap #work")).toEqual(["Plan"]);
    });
  });

  describe("line: with exclusions", () => {
    it("line:-x matches notes with a non-blank line without x", async () => {
      await createNote(v.a, "Only draft", "draft one\n\ndraft two\n---");
      await createNote(v.a, "Mixed", "draft one\nfinal copy");
      expect(await names("line:-draft")).toEqual(["Mixed"]);
      expect(await names("line:(-draft)")).toEqual(["Mixed"]);
      // Not mis-read as line:draft.
      expect(await names("line:draft")).toEqual(["Mixed", "Only draft"]);
    });

    it("combines with other terms and with -(...)", async () => {
      await createNote(v.a, "A", "alpha beta\nalpha gamma");
      await createNote(v.a, "B", "alpha beta");
      expect(await names("alpha line:(-beta)")).toEqual(["A"]);
      expect(await names("line:(alpha -beta)")).toEqual(["A"]);
      expect(await names("-line:(-beta)")).toEqual(["B"]);
    });
  });

  describe("file: and path:", () => {
    it("file: is accent-insensitive and path: matches folders", async () => {
      await createNote(v.a, "Projects/Nexus/Café plan", "x");
      await createNote(v.a, "Archive/Old", "y");
      expect(await names("file:cafe")).toEqual(["Café plan"]);
      expect(await names("path:projects/nexus")).toEqual(["Café plan"]);
      expect(await names("-path:Archive")).toEqual(["Café plan"]);
    });

    it('path: ending in "/" is a folder prefix, case-insensitive, with LIKE characters literal', async () => {
      await createNote(v.a, "Projects/Plan", "x");
      await createNote(v.a, "Old/Projects/Leftover", "x");
      await createNote(v.a, "Projects2/Other", "x");
      await createNote(v.a, "a_b/Under", "x");
      await createNote(v.a, "axb/Cross", "x");
      expect(await names('path:"Projects/"')).toEqual(["Plan"]);
      expect(await names("path:projects/")).toEqual(["Plan"]);
      // Without the slash it is a substring match.
      expect(await names("path:Projects")).toEqual(["Leftover", "Other", "Plan"]);
      expect(await names("path:a_b/")).toEqual(["Under"]);
      expect(await names("path:%/")).toEqual([]);
      expect(await names("-path:Projects/")).toEqual(["Cross", "Leftover", "Other", "Under"]);
    });
  });
});
