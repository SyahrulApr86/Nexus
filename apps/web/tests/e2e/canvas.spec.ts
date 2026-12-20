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

test("shapes and free drawings survive switching editors and reloading", async ({ page, api }) => {
  await openVault(page);
  await runCommand(page, "Create new canvas");
  await page.getByRole("button", { name: "Add ellipse" }).click();
  await expect.poll(async () => (await api.noteByPath("Untitled.canvas"))?.content).toContain('"nexusShape": "ellipse"');
  await page.getByRole("tab", { name: "Drawing", exact: true }).click();
  const area = page.locator(".excalidraw canvas").first();
  await expect(area).toBeVisible();
  const bounds = await area.boundingBox();
  expect(bounds).not.toBeNull();
  await page.getByRole("radio", { name: "Rectangle", exact: true }).check({ force: true });
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width / 2 + 140, bounds!.y + bounds!.height / 2 + 90, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await api.noteByPath("Untitled.canvas"))?.content, { timeout: 15000 }).toContain('"nexusDrawing"');
  await expect.poll(async () => {
    const content = (await api.noteByPath("Untitled.canvas"))?.content;
    return content ? JSON.parse(content).nexusDrawing?.elements?.length : 0;
  }, { timeout: 15000 }).toBeGreaterThan(0);
  await page.getByRole("tab", { name: "Cards", exact: true }).click();
  await expect(page.getByRole("group", { name: /Shape:/ })).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Drawing", exact: true }).click();
  await expect(area).toBeVisible();
  const canvas = await api.noteByPath("Untitled.canvas");
  expect(canvas?.content).toContain('"nexusShape": "ellipse"');
  expect(JSON.parse(canvas!.content).nexusDrawing.elements.length).toBeGreaterThan(0);
  await api.createNote("Drawing note", "![[Untitled.canvas]]\n");
  await page.reload();
  await page.getByRole("treeitem", { name: "Drawing note", exact: true }).click();
  const pane = page.getByRole("tabpanel", { name: "Drawing note", exact: true });
  await pane.getByRole("textbox", { name: "Note title" }).click();
  await expect(pane.getByRole("img", { name: /Drawing preview with/ })).toBeVisible();
});

test("drawing editor converts Mermaid into editable elements", async ({ page, api }) => {
  await openVault(page);
  await runCommand(page, "Create new canvas");
  await page.getByRole("tab", { name: "Drawing", exact: true }).click();
  await page.getByRole("button", { name: "More tools" }).click();
  await page.getByText(/Mermaid to Excalidraw/i).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Mermaid to Excalidraw" });
  await dialog.getByRole("textbox").fill("flowchart TD\n A[Start] --> B[Finish]");
  const preview = dialog.locator("canvas");
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext("2d");
    if (!ctx) return false;
    const pixels = ctx.getImageData(0, 0, element.width, element.height).data;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] > 0 && pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) return true;
    return false;
  }), { timeout: 20000 }).toBe(true);
  await expect(dialog.getByRole("button", { name: "Insert" })).toBeEnabled({ timeout: 20000 });
  await expect(async () => {
    await dialog.getByRole("button", { name: "Insert" }).click();
    await expect(dialog).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await expect.poll(async () => {
    const canvas = await api.noteByPath("Untitled.canvas");
    return canvas ? JSON.parse(canvas.content).nexusDrawing?.elements?.map((element: { text?: string }) => element.text).filter(Boolean) ?? [] : [];
  }, { timeout: 15000 }).toEqual(expect.arrayContaining(["Start", "Finish"]));
});
