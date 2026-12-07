import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect, openVault, JSON_HEADERS } from "./support/fixtures";
import { editor, focusEditorEnd, openNote } from "./support/workspace";

/*
 * A note changed elsewhere while this tab had unsaved edits. Changes on different lines merge on
 * their own; the same lines changed differently wait for the user, who can compare both versions.
 */

/** Hold this tab's saves of one note (503), so its edits stay unsaved while another write lands. */
async function holdSaves(page: Page, id: string) {
  let hold = true;
  await page.route(`**/api/notes/${id}`, async (route) => {
    if (hold && route.request().method() === "PATCH") return route.fulfill({ status: 503, body: "{}" });
    return route.fallback();
  });
  return () => {
    hold = false;
  };
}

async function writeElsewhere(page: Page, id: string, content: string, baseUpdatedAt: string) {
  const res = await page.request.patch(`/api/notes/${id}`, { headers: JSON_HEADERS, data: { content, baseUpdatedAt } });
  expect(res.ok(), await res.text()).toBe(true);
}

async function ready(page: Page, name: string) {
  await openVault(page);
  await page.waitForResponse((r) => r.url().includes("/api/vault/events") && r.status() === 200);
  await openNote(page, name);
}

async function typeAfter(page: Page, title: string, line: string, text: string) {
  await editor(page, title).getByText(line, { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

test("edits on different lines merge without asking", async ({ page, api }) => {
  const n = await api.createNote("Daily merge", "one\ntwo\nthree");
  await ready(page, "Daily merge");
  const release = await holdSaves(page, n.id);
  await typeAfter(page, "Daily merge", "one", " typed here");
  await writeElsewhere(page, n.id, "one\ntwo\nthree\nfour from the agent", n.updatedAt);
  release();
  await expect(editor(page, "Daily merge")).toContainText("four from the agent", { timeout: 10_000 });
  await expect.poll(async () => (await api.getNote(n.id)).content, { timeout: 10_000 }).toBe("one typed here\ntwo\nthree\nfour from the agent");
  await expect(page.getByText("Merged a change made elsewhere")).toBeVisible();
  await expect(page.getByRole("button", { name: "Compare…" })).toHaveCount(0);
});

test("compare shows both versions and keeps mine @smoke", async ({ page, api }) => {
  const n = await api.createNote("Clash", "first line");
  await ready(page, "Clash");
  const release = await holdSaves(page, n.id);
  await focusEditorEnd(page, "Clash");
  await page.keyboard.type(" plus my local edit");
  await writeElsewhere(page, n.id, "first line, changed on another device", n.updatedAt);
  release();

  // One notice, and a banner above the note that stays after the toast is gone.
  await expect(page.getByRole("status").filter({ hasText: "Changed elsewhere." })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("was changed elsewhere, so your edits aren’t saved yet")).toBeVisible();
  await page.getByRole("status").filter({ hasText: "Changed elsewhere." }).getByRole("button", { name: "Compare…" }).click();

  const dialog = page.getByRole("dialog", { name: "Compare versions of Clash" });
  await expect(dialog).toBeVisible();
  const diff = dialog.getByRole("region", { name: "Differences" });
  await expect(diff).toContainText("changed on another device");
  await expect(diff).toContainText("plus my local edit");
  const { violations } = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
  if (process.env.CONFLICT_SHOTS) await page.screenshot({ path: `${process.env.CONFLICT_SHOTS}/${test.info().project.name}.png` });

  // Closing decides nothing.
  await dialog.getByRole("button", { name: "Close and decide later" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Changed elsewhere." })).toBeVisible();
  expect((await api.getNote(n.id)).content).toBe("first line, changed on another device");

  await page.getByRole("status").filter({ hasText: "Changed elsewhere." }).getByRole("button", { name: "Compare…" }).click();
  await page.getByRole("dialog", { name: "Compare versions of Clash" }).getByRole("button", { name: "Keep mine" }).click();
  await expect.poll(async () => (await api.getNote(n.id)).content, { timeout: 10_000 }).toBe("first line plus my local edit");
  await expect(page.getByRole("status").filter({ hasText: "Changed elsewhere." })).toHaveCount(0);
});

test("load theirs replaces the local text", async ({ page, api }) => {
  const n = await api.createNote("Theirs wins", "start");
  await ready(page, "Theirs wins");
  const release = await holdSaves(page, n.id);
  await focusEditorEnd(page, "Theirs wins");
  await page.keyboard.type(" mine");
  await writeElsewhere(page, n.id, "start theirs", n.updatedAt);
  release();
  await page.getByRole("button", { name: "Compare…" }).first().click({ timeout: 10_000 });
  await page.getByRole("dialog", { name: "Compare versions of Theirs wins" }).getByRole("button", { name: "Load theirs" }).click();
  await expect(editor(page, "Theirs wins")).toHaveText("start theirs");
  await page.waitForTimeout(1500);
  expect((await api.getNote(n.id)).content).toBe("start theirs");
});

test("take their side of one difference and keep mine for the rest", async ({ page, api }) => {
  const n = await api.createNote("Pick", "alpha\nbravo\ncharlie\ndelta\necho");
  await ready(page, "Pick");
  const release = await holdSaves(page, n.id);
  await typeAfter(page, "Pick", "bravo", " mine");
  await typeAfter(page, "Pick", "delta", " mine");
  await writeElsewhere(page, n.id, "alpha\nbravo theirs\ncharlie\ndelta theirs\necho", n.updatedAt);
  release();
  await page.getByRole("button", { name: "Compare…" }).first().click({ timeout: 10_000 });
  const dialog = page.getByRole("dialog", { name: "Compare versions of Pick" });
  await dialog.getByRole("region", { name: "Difference 1 of 2" }).getByRole("button", { name: "Use theirs here" }).click();
  await dialog.getByRole("button", { name: "Save with 1 of theirs" }).click();
  await expect.poll(async () => (await api.getNote(n.id)).content, { timeout: 10_000 }).toBe("alpha\nbravo theirs\ncharlie\ndelta mine\necho");
  await expect(editor(page, "Pick")).toContainText("bravo theirs");
});
