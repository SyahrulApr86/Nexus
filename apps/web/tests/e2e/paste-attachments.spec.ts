import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, openVault } from "./support/fixtures";
import { focusEditorEnd, openNote, openSettings } from "./support/workspace";

const PNG = readFileSync(path.join(__dirname, "fixtures", "tide-chart.png")).toString("base64");

test("paste a web page: it becomes Markdown and its image an attachment", async ({ page, api }) => {
  const note = await api.createNote("Clippings", "");
  await openVault(page);
  await openNote(page, "Clippings");
  const ed = await focusEditorEnd(page, "Clippings");

  await ed.evaluate((el, b64) => {
    const data = new DataTransfer();
    data.setData(
      "text/html",
      `<meta charset="utf-8"><h2>Harbour</h2><ul><li><strong>High</strong> tide at <a href="https://tides.example/today">noon</a></li><li>Low at six</li></ul><p><img src="data:image/png;base64,${b64}" alt="chart"></p><script>window.__pwned = 1</script>`,
    );
    data.setData("text/plain", "Harbour\nHigh tide at noon\nLow at six");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, PNG);

  await expect
    .poll(async () => (await api.getNote(note.id)).content, { timeout: 15_000 })
    .toMatch(/^## Harbour\n\n- \*\*High\*\* tide at \[noon\]\(https:\/\/tides\.example\/today\)\n- Low at six\n\n!\[\[Attachments\/Pasted image \d{14}\.png\]\]$/);
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(page.getByRole("tabpanel", { name: "Clippings" }).locator("img.cm-att-image")).toBeVisible();
});

test("Ctrl+Shift+V pastes the plain text", async ({ page, api }) => {
  const note = await api.createNote("Plain", "");
  await openVault(page);
  await openNote(page, "Plain");
  const ed = await focusEditorEnd(page, "Plain");
  // The key press arms plain mode; it is dispatched to the editor rather than typed, so the browser
  // does not also paste the real (shared) system clipboard.
  await ed.evaluate((el) => {
    const mac = /Mac/.test(navigator.platform);
    const key = new KeyboardEvent("keydown", { key: "V", code: "KeyV", shiftKey: true, ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true });
    Object.defineProperty(key, "keyCode", { value: 86 });
    el.dispatchEvent(key);
    const data = new DataTransfer();
    data.setData("text/html", "<h1>Big</h1>");
    data.setData("text/plain", "Big");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(async () => (await api.getNote(note.id)).content, { timeout: 15_000 }).toBe("Big");
});

test("rename an attachment from the file explorer: links follow", async ({ page, api }) => {
  const up = await page.request.post("/api/attachments", {
    multipart: { file: { name: "photo.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") }, folder: "Attachments" },
  });
  expect(up.status(), await up.text()).toBe(201);
  const note = await api.createNote("Album", "Cover: ![[photo.png|200]] and ![x](Attachments/photo.png)");
  await openVault(page);

  const row = page.getByRole("tree", { name: "Notes and folders" }).getByRole("treeitem", { name: /photo\.png/ });
  if (!(await row.isVisible())) await page.getByRole("treeitem", { name: "Attachments" }).click();
  await row.focus();
  await page.keyboard.press("F2");
  const dialog = page.getByRole("dialog", { name: "Rename photo.png" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name or path" }).fill("Media/sunrise");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Renamed. Updated links in 1 note")).toBeVisible();
  expect((await api.getNote(note.id)).content).toBe("Cover: ![[sunrise.png|200]] and ![x](Media/sunrise.png)");
  await expect(page.getByRole("treeitem", { name: /sunrise\.png/ })).toBeAttached();
});

test("link format setting: a pasted image is embedded as Markdown", async ({ page, api }) => {
  const note = await api.createNote("Formats", "");
  await openVault(page);
  const settings = await openSettings(page);
  await settings.getByRole("tab", { name: "Files and links" }).click();
  await settings.getByRole("radio", { name: /Markdown/ }).check();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  await openNote(page, "Formats");
  const ed = await focusEditorEnd(page, "Formats");
  await ed.evaluate((el, b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "tide chart.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, PNG);
  await expect.poll(async () => (await api.getNote(note.id)).content, { timeout: 15_000 }).toBe("![tide chart](Attachments/tide%20chart.png)");
});
