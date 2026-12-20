import { test, expect, openVault } from "./support/fixtures";

test("a long note scrolls inside its pane without making the page itself scrollable", async ({ page, api }) => {
  const body = Array.from(
    { length: 220 },
    (_, i) => `## Section ${i}\n\nParagraph ${i} with enough text to wrap across a couple of lines when the note is shown in the workspace.`,
  ).join("\n\n");
  await api.createNote("Long note", body);
  await openVault(page);
  await page.getByRole("treeitem", { name: "Long note", exact: true }).click();

  const pane = page.getByRole("tabpanel", { name: "Long note" });
  await expect(pane.getByRole("textbox", { name: "Long note, note text" })).toBeVisible();

  const pageOverflow = () =>
    page.evaluate(() => ({
      document: document.documentElement.scrollHeight - window.innerHeight,
      body: document.body.scrollHeight - window.innerHeight,
      rootOverflow: getComputedStyle(document.documentElement).overflowY,
      bodyOverflow: getComputedStyle(document.body).overflowY,
    }));

  await expect.poll(async () => (await pageOverflow()).document).toBeLessThanOrEqual(1);
  expect((await pageOverflow()).body).toBeLessThanOrEqual(1);
  expect((await pageOverflow()).rootOverflow).toBe("hidden");
  expect((await pageOverflow()).bodyOverflow).toBe("hidden");
  await page.evaluate(() => window.scrollTo(0, 99999));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const scroller = pane.locator("[data-scroll-root]");
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

  await pane.getByRole("button", { name: "Switch to reading view" }).click();
  await expect(pane.getByRole("button", { name: "Switch to editing view" })).toBeVisible();
  await expect.poll(async () => (await pageOverflow()).document).toBeLessThanOrEqual(1);
  await page.evaluate(() => window.scrollTo(0, 99999));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
