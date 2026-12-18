import { test, expect, openVault } from "./support/fixtures";
import { pressUntilVisible } from "./support/workspace";

test("reading view: a task checkbox toggles the task in the note", async ({ page, api }) => {
  const note = await api.createNote(
    "Errands",
    "# Errands\n\n- [ ] Buy rope\n- [x] Book the ferry\n\n```ts\nconst knots = 3;\n```\n",
  );
  await openVault(page);
  await page.getByRole("treeitem", { name: "Errands", exact: true }).click();

  // Mod+E switches to the reading view.
  const pane = page.getByRole("tabpanel", { name: "Errands" });
  await pressUntilVisible(page, "ControlOrMeta+E", pane.getByRole("button", { name: "Switch to editing view" }));
  const rope = pane.getByRole("listitem").filter({ hasText: "Buy rope" }).getByRole("checkbox");
  const ferry = pane.getByRole("listitem").filter({ hasText: "Book the ferry" }).getByRole("checkbox");
  await expect(rope).not.toBeChecked();
  await expect(ferry).toBeChecked();
  // The code block renders as code, not as text.
  await expect(pane.locator("pre code")).toContainText("const knots = 3;");

  // Keyboard: the checkbox takes focus and Space toggles it.
  await rope.focus();
  await page.keyboard.press("Space");
  await expect(rope).toBeChecked();
  await expect(rope).toBeFocused();
  await expect.poll(async () => (await api.getNote(note.id)).content).toContain("- [x] Buy rope");

  await ferry.click();
  await expect(ferry).not.toBeChecked();
  await expect.poll(async () => (await api.getNote(note.id)).content).toContain("- [ ] Book the ferry");
});

test("Live Preview renders Markdown tables and lets the user edit a row", async ({ page, api }) => {
  const note = await api.createNote(
    "Versions",
    "Versions\n\n| Version | Period |\n|---|---|\n| v1 | **July** |\n| v2 | October |\n\nAfter the table\n",
  );
  await openVault(page);
  await page.getByRole("treeitem", { name: "Versions", exact: true }).click();
  const pane = page.getByRole("tabpanel", { name: "Versions" });
  const table = pane.locator(".cm-lp-table table");
  await expect(table.getByRole("columnheader")).toHaveText(["Version", "Period"]);
  await expect(table.locator("strong")).toHaveText("July");

  await table.getByRole("cell", { name: "October" }).click();
  await expect(table).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(" ");
  await pane.locator(".cm-line", { hasText: "After the table" }).click();
  await expect(table.getByRole("cell", { name: "October" })).toBeVisible();
  await expect.poll(async () => (await api.getNote(note.id)).content).toContain("|  v2 | October |");

  await pane.locator(".cm-line", { hasText: "Versions" }).click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(table).toHaveCount(0);
  await expect(pane.locator(".cm-line", { hasText: "| Version | Period |" })).toBeVisible();
});

test("Mermaid, PlantUML and LaTeX render in Live Preview and reading view", async ({ page, api }) => {
  await api.createNote("Rich diagrams", [
    "Introduction",
    "The formula is $x^2$.",
    "$$\n\\frac{1}{2}\n$$",
    "```mermaid\nflowchart TD\n  A --> B\n```",
    "```plantuml\n@startuml\nAlice -> Bob: Hello\n@enduml\n```",
    "```puml\nclass Order\nclass Item\nOrder *-- Item\n```",
    "End",
  ].join("\n\n"));
  await openVault(page);
  await page.getByRole("treeitem", { name: "Rich diagrams", exact: true }).click();
  const pane = page.getByRole("tabpanel", { name: "Rich diagrams" });
  await pane.locator(".cm-line", { hasText: "End" }).click();
  await expect(pane.locator(".cm-lp-math-inline .math")).toBeVisible();
  await expect(pane.locator(".cm-lp-math .math-block")).toBeVisible();
  await expect(pane.locator(".cm-lp-diagram .mermaid-diagram svg")).toBeVisible();
  await expect(pane.locator(".cm-lp-diagram .plantuml-diagram img")).toHaveCount(2);

  const viewer = page.locator("dialog.diagram-zoom");
  await pane.locator(".cm-lp-diagram .mermaid-diagram").click();
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(".diagram-zoom-level")).toHaveText("100%");
  await viewer.getByRole("button", { name: "Zoom in" }).click();
  await expect(viewer.locator(".diagram-zoom-level")).toHaveText("125%");
  await viewer.getByRole("button", { name: "Zoom out" }).click();
  await expect(viewer.locator(".diagram-zoom-level")).toHaveText("100%");
  await viewer.getByRole("button", { name: "Source", exact: true }).click();
  await expect(viewer.locator(".diagram-zoom-source")).toContainText("flowchart TD");
  await viewer.getByRole("button", { name: "Edit source" }).click();
  await expect(viewer).toHaveCount(0);
  await expect(pane.locator(".cm-line", { hasText: "flowchart TD" })).toBeVisible();

  await pressUntilVisible(page, "ControlOrMeta+E", pane.getByRole("button", { name: "Switch to editing view" }));
  await expect(pane.locator(".reading .math")).toHaveCount(2);
  const readingDiagram = pane.locator(".reading .mermaid-diagram");
  await expect(readingDiagram.locator("svg")).toBeVisible();
  await expect(pane.locator(".reading .plantuml-diagram img")).toHaveCount(2);
  await readingDiagram.click();
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Edit source" })).toHaveCount(0);
  await viewer.getByRole("button", { name: "Source", exact: true }).click();
  await expect(viewer.locator(".diagram-zoom-source")).toContainText("flowchart TD");
  await viewer.getByRole("button", { name: "Diagram", exact: true }).click();
  await expect(viewer.locator(".diagram-zoom-canvas svg")).toBeVisible();
  await viewer.getByRole("button", { name: "Close diagram" }).click();
  await expect(viewer).toHaveCount(0);

  await pane.locator(".reading .plantuml-diagram").first().click();
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(".diagram-zoom-canvas img")).toBeVisible();
  await viewer.getByRole("button", { name: "Close diagram" }).click();
  await expect(viewer).toHaveCount(0);
});
