import { test, expect, openVault } from "./support/fixtures";
import { runCommand } from "./support/workspace";

type CanvasDoc = { nodes: { type: string; text?: string }[]; edges: unknown[] };

test("create a canvas and add a text card", async ({ page, api }) => {
  await openVault(page);
  await runCommand(page, "Create new canvas");

  const tools = page.getByRole("toolbar", { name: "Canvas tools" });
  await expect(tools).toBeVisible();
  await expect.poll(async () => (await api.tree()).notes.map((n) => n.path)).toContain("Untitled.canvas");

  await tools.getByRole("button", { name: "Add text card" }).click();
  // A new text card opens for typing.
  const card = page.getByRole("textbox").filter({ visible: true }).last();
  await expect(card).toBeFocused();
  await page.keyboard.type("Survey the north pier");
  await page.keyboard.press("Escape");

  await expect
    .poll(async () => {
      const canvas = await api.noteByPath("Untitled.canvas");
      const doc = JSON.parse(canvas?.content || "{}") as CanvasDoc;
      return doc.nodes?.filter((n) => n.type === "text").map((n) => n.text);
    }, { timeout: 15_000 })
    .toEqual(["Survey the north pier"]);

  // The card is still there after a reload.
  await page.reload();
  await expect(page.getByText("Survey the north pier")).toBeVisible();
});

test("create a diagram from a note and open its canvas", async ({ page, api }) => {
  const note = await api.createNote("Project", "# Project\n\nSome context.\n");
  await openVault(page);
  await page.getByRole("treeitem", { name: "Project", exact: true }).click();
  const pane = page.getByRole("tabpanel", { name: "Project", exact: true });
  await pane.getByRole("button", { name: "Insert diagram" }).click();
  await expect.poll(async () => (await api.getNote(note.id)).content).toContain("![[Project - Diagram.canvas]]");
  await expect.poll(async () => (await api.tree()).notes.map((item) => item.path)).toContain("Project - Diagram.canvas");
  await pane.getByRole("textbox", { name: "Note title" }).click();
  const link = pane.getByRole("link", { name: "Open canvas Project - Diagram.canvas" });
  await expect(link).toBeVisible();
  await link.click();
  const tools = page.getByRole("toolbar", { name: "Canvas tools" });
  await expect(tools).toBeVisible();
  await tools.getByRole("button", { name: "Add text card" }).click();
  const card = page.getByRole("textbox").filter({ visible: true }).last();
  await expect(card).toBeFocused();
  await page.keyboard.type("A shared diagram");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await api.noteByPath("Project - Diagram.canvas"))?.content).toContain("A shared diagram");
  await page.getByRole("button", { name: "Navigate back" }).click();
  await expect(page.locator(".canvas-embed-preview svg")).toBeVisible();
  await expect(page.locator(".canvas-embed-preview")).toContainText("A shared diagram");
  await pane.getByRole("button", { name: "Switch to reading view" }).click();
  await expect(pane.locator(".canvas-embed-preview")).toContainText("A shared diagram");
  await expect(pane.getByRole("link", { name: "Open canvas Project - Diagram.canvas" })).toBeVisible();
  const canvas = await api.noteByPath("Project - Diagram.canvas");
  expect(canvas).toBeDefined();
  const updated = canvas!.content.replace("A shared diagram", "Updated diagram");
  const response = await page.request.patch(`/api/notes/${canvas!.id}`, { data: { content: updated } });
  expect(response.ok()).toBe(true);
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("nexus:canvas-saved", { detail: id })), canvas!.id);
  await expect(pane.locator(".canvas-embed-preview")).toContainText("Updated diagram");
});

test("a missing canvas embed does not offer to create a note", async ({ page, api }) => {
  await api.createNote("Missing diagram", "![[Gone.canvas]]\n");
  await openVault(page);
  await page.getByRole("treeitem", { name: "Missing diagram", exact: true }).click();
  const pane = page.getByRole("tabpanel", { name: "Missing diagram", exact: true });
  await pane.getByRole("textbox", { name: "Note title" }).click();
  await expect(pane.getByText("Canvas not found. It may have been moved or deleted.")).toBeVisible();
  await expect(pane.locator(".embed-title")).not.toHaveAttribute("href");
});

test("inserting a diagram preserves frontmatter when the editor cursor starts there", async ({ page, api }) => {
  const note = await api.createNote("With properties", "---\ntype: note\nproject: Yandok\n---\n\n# Body\n");
  await openVault(page);
  await page.getByRole("treeitem", { name: "With properties", exact: true }).click();
  const pane = page.getByRole("tabpanel", { name: "With properties", exact: true });
  await pane.getByRole("button", { name: "Insert diagram" }).click();
  await expect.poll(async () => (await api.getNote(note.id)).content).toMatch(/^---\ntype: note\nproject: Yandok\n---\n\n!\[\[With properties - Diagram\.canvas\]\]/);
  await expect(pane.getByRole("button", { name: "Properties" })).toBeVisible();
});
