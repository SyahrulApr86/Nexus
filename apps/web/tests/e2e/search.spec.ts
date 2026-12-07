import { test, expect, openVault } from "./support/fixtures";
import { editor, expectSaved, focusEditorEnd, openNote, openQuickSwitcher, pressUntilVisible } from "./support/workspace";

test("tags pane and search with operators", async ({ page, api }) => {
  await api.createNote("Projects/Alpha plan", "Kickoff for the harbour survey. #planning #work/meetings");
  await api.createNote("Projects/Beta draft", "Draft of the harbour budget. #planning #draft");
  await api.createNote("Journal/Monday", "Walked along the harbour. #personal");
  await openVault(page);

  // Tags pane: every tag with its note count; nested tags keep their parent.
  const right = page.getByRole("complementary", { name: "Right sidebar" });
  await right.getByRole("tab", { name: "Tags" }).click();
  const tagsPanel = right.getByRole("tabpanel", { name: "Tags" });
  await expect(tagsPanel).toContainText("planning");
  await expect(tagsPanel).toContainText("personal");

  // Search, opened with Mod+Shift+F.
  const input = page.getByRole("searchbox", { name: "Search notes" });
  await pressUntilVisible(page, "ControlOrMeta+Shift+F", input);
  await expect(input).toBeFocused();
  const left = page.getByRole("complementary", { name: "Left sidebar" });
  const results = left.getByRole("tabpanel", { name: "Search" }).getByRole("listitem");

  const search = async (query: string, expected: string[]) => {
    await input.fill(query);
    await expect(page.getByRole("status").filter({ hasText: query })).toBeAttached();
    await expect(results).toHaveCount(expected.length);
    for (const name of expected) await expect(results.filter({ hasText: name })).toHaveCount(1);
  };

  await search("harbour", ["Alpha plan", "Beta draft", "Monday"]);
  await search("harbour #planning", ["Alpha plan", "Beta draft"]);
  await search("harbour -#draft", ["Alpha plan", "Monday"]);
  await search("path:Journal harbour", ["Monday"]);
  await search("tag:work", ["Alpha plan"]); // a nested tag matches its parent
  await search('file:"Beta draft"', ["Beta draft"]);
  await search("harbour (budget OR survey)", ["Alpha plan", "Beta draft"]);

  // A hit opens the note at its first match; the search term is highlighted in the snippet.
  await input.fill("survey");
  await expect(results).toHaveCount(1);
  await expect(results.locator("mark").first()).toHaveText("survey");
  await results.getByRole("button").click();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Alpha plan");
  await expect(editor(page, "Alpha plan")).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe("survey");
});

/*
 * Behaviour owned by the search view itself. It holds with the paged engine and with the older
 * bare-array answer alike; sorting, "Load more", "Did you mean" and the close-match note are
 * driven through a stubbed /api/search below.
 */
test("recent searches, operator help and search in folder", async ({ page, api }) => {
  await api.createNote("Projects/Alpha plan", "Kickoff for the harbour survey.");
  await api.createNote("Projects/Beta draft", "Draft of the harbour budget.");
  await api.createNote("Journal/Monday", "Walked along the harbour.");
  // Folders whose paths contain "Projects" without being it: the engine's path: matches them all.
  await api.createNote("Archive/Projects/Old plan", "Old harbour plan.");
  await api.createNote("Old Projects/Gamma", "Gamma harbour.");
  await api.createNote("MyProjects/Delta", "Delta harbour.");
  await openVault(page);

  const input = page.getByRole("searchbox", { name: "Search notes" });
  await pressUntilVisible(page, "ControlOrMeta+Shift+F", input);
  const left = page.getByRole("complementary", { name: "Left sidebar" });
  const panel = left.getByRole("tabpanel", { name: "Search" });
  const recent = panel.getByRole("list", { name: "Recent searches" });

  // Enter remembers a search; an empty, focused field lists it.
  await input.fill("harbour");
  await expect(page.getByRole("status").filter({ hasText: "harbour" })).toBeAttached();
  await input.press("Enter");
  await input.fill("budget");
  await expect(page.getByRole("status").filter({ hasText: "budget" })).toBeAttached();
  await input.press("Enter");
  await input.fill("");
  await expect(recent.getByRole("listitem")).toHaveCount(2);
  await expect(recent.getByRole("listitem").first()).toContainText("budget");

  // Picking one searches again; removing one keeps the other; Clear empties the list.
  await recent.getByRole("button", { name: "harbour", exact: true }).click();
  await expect(input).toHaveValue("harbour");
  await expect(panel.getByRole("listitem")).toHaveCount(6);
  await input.fill("");
  await recent.getByRole("button", { name: "Remove “budget” from recent searches" }).click();
  await expect(recent.getByRole("listitem")).toHaveCount(1);
  await panel.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(recent).toBeHidden();

  // The operator help inserts an example into the query.
  await input.fill("harbour");
  await panel.getByRole("button", { name: "Search operators" }).click();
  const help = panel.getByRole("group", { name: "Search operators" });
  await expect(help).toBeVisible();
  await help.getByRole("button", { name: /^path:folder\// }).click();
  await expect(help).toBeHidden();
  await expect(input).toHaveValue("harbour path:folder/");
  await expect(input).toBeFocused();

  // "Search in folder" from a folder's context menu scopes the search to that folder.
  await left.getByRole("tab", { name: "Files" }).click();
  await left.getByRole("treeitem", { name: "Projects", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Search in folder" }).click();
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('path:"Projects/" ');
  const results = panel.getByRole("listitem");
  await expect(results).toHaveCount(2);
  await expect(results.filter({ hasText: "Alpha plan" })).toHaveCount(1);
  await expect(results.filter({ hasText: "Beta draft" })).toHaveCount(1);
  await input.press("End");
  await input.pressSequentially("harbour");
  await expect(page.getByRole("status").filter({ hasText: "harbour" })).toBeAttached();
  await expect(results).toHaveCount(2);
  await expect(results.filter({ hasText: "Old plan" })).toHaveCount(0);
});

/** A stubbed paged engine: `total` hits for any query, a suggestion and close matches for "harbr". */
async function stubSearch(page: import("@playwright/test").Page, total: number) {
  const requests: URL[] = [];
  const state = { fail: false };
  await page.route(/\/api\/search\?/, async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    if (state.fail) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const q = url.searchParams.get("q") ?? "";
    const hits = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, k) => {
      const i = offset + k;
      return {
        id: `stub-${i}`,
        path: `Stub/Hit ${i}`,
        name: `Hit ${i}`,
        snippet: "a <<harbor>> b",
        snippets: ["a <<harbor>> b"],
        matchCount: i === 0 ? 3 : 1,
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
    });
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        hits,
        hasMore: offset + limit < total,
        suggestion: q === "harbr" ? "harbor" : null,
        fuzzy: q === "harbr",
        terms: [q],
      }),
    });
  });
  return { requests, state };
}

test("search view paging, sort, suggestion and keyboard against a stubbed engine", async ({ page, api }) => {
  await api.createNote("Scratch", "Typing here saves the note.");
  await openVault(page);
  // Open first: the quick switcher's options and the sort dropdown's share the option role.
  await openNote(page, "Scratch");
  const stub = await stubSearch(page, 160);

  const input = page.getByRole("searchbox", { name: "Search notes" });
  await pressUntilVisible(page, "ControlOrMeta+Shift+F", input);
  const panel = page.getByRole("complementary", { name: "Left sidebar" }).getByRole("tabpanel", { name: "Search" });
  const hits = panel.getByRole("button").filter({ hasText: /^Hit \d+/ });

  await input.fill("harbr");
  await expect(hits).toHaveCount(50);
  await expect(panel.getByText("Showing close matches", { exact: true })).toBeVisible();
  // The badge reads as a number of matches, not a bare digit.
  await expect(hits.first()).toHaveAccessibleName(/Hit 0\s*3 matches/);
  await expect(panel.getByRole("status")).toContainText("50+ notes");

  // Load more appends a page from where the last one ended; a duplicate is not shown twice.
  const more = panel.getByRole("button", { name: "Load more" });
  await more.click();
  await expect(hits).toHaveCount(100);
  await more.click();
  await expect(hits).toHaveCount(150);
  expect(stub.requests.map((u) => u.searchParams.get("offset"))).toEqual([null, "50", "100"]);

  // A save refreshes the results in the background without dropping the pages loaded so far.
  const before = stub.requests.length;
  await focusEditorEnd(page, "Scratch");
  await page.keyboard.type(" More.");
  await expectSaved(page);
  await expect.poll(() => stub.requests.length).toBeGreaterThan(before);
  const refresh = stub.requests.slice(before).map((u) => [u.searchParams.get("offset"), u.searchParams.get("limit")]);
  expect(refresh.slice(0, 2)).toEqual([
    [null, "100"],
    ["100", "50"],
  ]);
  await expect(hits).toHaveCount(150);

  // Sort is sent to the engine, and a new sort starts over at one page.
  const sortAt = stub.requests.length;
  await panel.getByRole("combobox", { name: "Sort" }).selectOption("modified");
  await expect.poll(() => stub.requests.length).toBeGreaterThan(sortAt);
  const sorted = stub.requests[sortAt];
  expect(sorted.searchParams.get("sort")).toBe("modified");
  expect(sorted.searchParams.get("limit")).toBe("50");
  await expect(hits).toHaveCount(50);

  // Arrow keys: from the field into the hits and back.
  await input.focus();
  await input.press("ArrowDown");
  await expect(hits.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(hits.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(hits.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(input).toBeFocused();

  // A failed Load more says so and can be tried again.
  stub.state.fail = true;
  await more.click();
  const retry = panel.getByRole("button", { name: "Couldn’t load more. Try again" });
  await expect(retry).toBeVisible();
  stub.state.fail = false;
  await retry.click();
  await expect(hits).toHaveCount(100);

  // "Did you mean" puts the suggestion in the field.
  await panel.getByRole("button", { name: "harbor", exact: true }).click();
  await expect(input).toHaveValue("harbor");
  await expect(panel.getByText("Showing close matches", { exact: true })).toBeHidden();
});

test("a hit opens the reading view at its first match", async ({ page, api }) => {
  const filler = Array.from({ length: 80 }, (_, i) => `Filler paragraph ${i} about nothing in particular.`).join("\n\n");
  await api.createNote("Long read", `# Long read\n\n${filler}\n\nThe lighthouse keeper waved.`);
  await openVault(page);
  await openNote(page, "Long read");
  const pane = page.getByRole("tabpanel", { name: "Long read" });
  await pressUntilVisible(page, "ControlOrMeta+E", pane.getByRole("button", { name: "Switch to editing view" }));

  const input = page.getByRole("searchbox", { name: "Search notes" });
  await pressUntilVisible(page, "ControlOrMeta+Shift+F", input);
  await input.fill("lighthouse");
  const results = page.getByRole("complementary", { name: "Left sidebar" }).getByRole("tabpanel", { name: "Search" }).getByRole("listitem");
  await expect(results).toHaveCount(1);
  await results.getByRole("button").click();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe("lighthouse");
  await expect(pane.getByText("The lighthouse keeper waved.")).toBeInViewport();
});

test("quick switcher forgives accents and a typo", async ({ page, api }) => {
  await api.createNote("Café menu", "Espresso and cake.");
  await api.createNote("Meeting notes", "Agenda.");
  await api.createNote("Mentoring", "Plans.");
  await openVault(page);

  const box = await openQuickSwitcher(page);
  await box.fill("cafe");
  await expect(page.getByRole("option").first()).toContainText("Café menu");
  await box.fill("meetnig");
  await expect(page.getByRole("option").first()).toContainText("Meeting notes");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Meeting notes");
});
