import { test, expect, openVault } from "./support/fixtures";

const tabsIn = (page: import("@playwright/test").Page) => page.locator("#workbench").getByRole("tab");

async function closeAllTabs(page: import("@playwright/test").Page) {
  const tabs = tabsIn(page);
  await expect(async () => {
    if ((await tabs.count()) > 0) await page.keyboard.press("Alt+W");
    await expect(tabs).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

test("preview tabs are italic, replaced by the next note, and pinned by editing or double-clicking", async ({ page, api }) => {
  await api.createNote("Alpha", "Alpha text.");
  await api.createNote("Beta", "Beta text.");
  await api.createNote("Gamma", "Gamma text.");
  await api.createNote("Delta", "Delta text.");
  await openVault(page);
  await expect(page.getByRole("treeitem", { name: "Alpha", exact: true })).toBeVisible();
  await closeAllTabs(page);

  const tabs = tabsIn(page);
  const tree = (name: string) => page.getByRole("treeitem", { name, exact: true });

  await tree("Alpha").click();
  await expect(tabs).toHaveCount(1);
  const alpha = tabs.filter({ hasText: "Alpha" });
  await expect(alpha).toHaveAttribute("aria-selected", "true");
  await expect(alpha).toHaveAttribute("title", /Preview tab/);
  await expect(alpha.locator("span.italic")).toHaveText("Alpha");

  await tree("Beta").click();
  await expect(tabs).toHaveCount(1);
  await expect(alpha).toHaveCount(0);
  const beta = tabs.filter({ hasText: "Beta" });
  await expect(beta.locator("span.italic")).toHaveText("Beta");

  // Double-clicking the preview tab makes it persistent, so the next note opens beside it.
  await beta.dblclick();
  await expect(beta).not.toHaveAttribute("title", /Preview tab/);
  await expect(beta.locator("span.italic")).toHaveCount(0);

  await tree("Gamma").click();
  await expect(tabs).toHaveCount(2);
  const gamma = tabs.filter({ hasText: "Gamma" });
  await expect(gamma.locator("span.italic")).toHaveText("Gamma");

  // The new preview replaces the previous preview tab, never a persistent one.
  await tree("Delta").click();
  await expect(tabs).toHaveCount(2);
  await expect(gamma).toHaveCount(0);
  const delta = tabs.filter({ hasText: "Delta" });
  await expect(delta.locator("span.italic")).toHaveText("Delta");

  // Editing the note pins its preview tab.
  const editor = page.getByRole("tabpanel", { name: "Delta" }).getByRole("textbox", { name: "Delta, note text" });
  await editor.click();
  await page.keyboard.type(" Edited.");
  await expect(delta.locator("span.italic")).toHaveCount(0);

  await tree("Alpha").click();
  await expect(tabs).toHaveCount(3);
  await expect(tabs.filter({ hasText: "Alpha" }).locator("span.italic")).toHaveText("Alpha");

  // Double-clicking the note in the explorer also keeps the tab open.
  await tree("Alpha").dblclick();
  await expect(tabs.filter({ hasText: "Alpha" }).locator("span.italic")).toHaveCount(0);

  await tree("Gamma").click();
  await expect(tabs).toHaveCount(4);
  const gamma2 = tabs.filter({ hasText: "Gamma" });
  await gamma2.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Keep tab open" }).click();
  await expect(gamma2.locator("span.italic")).toHaveCount(0);

  await tree("Beta").click();
  await expect(tabs).toHaveCount(4);
  await expect(tabs.filter({ hasText: "Beta" })).toHaveAttribute("aria-selected", "true");
});

test("tabs drag to reorder, pin when dragged, and move to the other pane", async ({ page, api }) => {
  await api.createNote("One", "First.");
  await api.createNote("Two", "Second.");
  await api.createNote("Three", "Third.");
  await api.createNote("Four", "Fourth.");
  await openVault(page);
  await expect(page.getByRole("treeitem", { name: "One", exact: true })).toBeVisible();
  await closeAllTabs(page);

  const tabs = tabsIn(page);
  const tree = (name: string) => page.getByRole("treeitem", { name, exact: true });

  await tree("One").dblclick();
  await expect(tabs).toHaveCount(1);
  await tree("Two").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabs).toHaveCount(2);
  await tree("Three").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabs).toHaveText([/One/, /Two/, /Three/]);

  const one = tabs.filter({ hasText: "One" });
  const two = tabs.filter({ hasText: "Two" });
  const three = tabs.filter({ hasText: "Three" });
  await three.dragTo(one, { targetPosition: { x: 4, y: 20 } });
  await expect(tabs).toHaveText([/Three/, /One/, /Two/]);
  await expect(three).toHaveAttribute("aria-selected", "true");

  // A preview tab dragged to a new slot also becomes persistent.
  await tree("Four").click();
  await expect(tabs).toHaveCount(4);
  const four = tabs.filter({ hasText: "Four" });
  await expect(four.locator("span.italic")).toHaveText("Four");
  await four.dragTo(two, { targetPosition: { x: 4, y: 20 } });
  await expect(tabs).toHaveText([/Three/, /One/, /Four/, /Two/]);
  await expect(four.locator("span.italic")).toHaveCount(0);

  // Split, then drag a tab from the left group into the right group.
  await tabs.filter({ hasText: "Two" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open to the right" }).click();
  const groups = page.locator("#workbench [role=tablist]");
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(1).getByRole("tab")).toHaveCount(1);

  const leftOne = groups.nth(0).getByRole("tab", { name: "One", exact: true });
  await leftOne.dragTo(groups.nth(1), { targetPosition: { x: 8, y: 16 } });
  await expect(groups.nth(0).getByRole("tab", { name: "One", exact: true })).toHaveCount(0);
  await expect(groups.nth(1).getByRole("tab")).toHaveText([/One/, /Two/]);
});
