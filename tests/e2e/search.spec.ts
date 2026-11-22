import { test, expect, openVault } from "./support/fixtures";
import { editor, openQuickSwitcher, pressUntilVisible } from "./support/workspace";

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
 * bare-array answer alike; sorting, "Load more", "Did you mean" and the close-match note need the
 * paged engine and are covered by tests/integration/search.test.ts on the API side.
 */
test("recent searches, operator help and search in folder", async ({ page, api }) => {
  await api.createNote("Projects/Alpha plan", "Kickoff for the harbour survey.");
  await api.createNote("Projects/Beta draft", "Draft of the harbour budget.");
  await api.createNote("Journal/Monday", "Walked along the harbour.");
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
  await expect(panel.getByRole("listitem")).toHaveCount(3);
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
  await left.getByRole("treeitem", { name: "Projects" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Search in folder" }).click();
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('path:"Projects/" ');
  const results = panel.getByRole("listitem");
  await expect(results).toHaveCount(2);
  await expect(results.filter({ hasText: "Alpha plan" })).toHaveCount(1);
  await expect(results.filter({ hasText: "Beta draft" })).toHaveCount(1);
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
