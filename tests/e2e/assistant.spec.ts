import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { test, expect, openVault, isPhone } from "./support/fixtures";
import { FAKE_AI_URL } from "./support/env";
import { openNote, openSettings, runCommand } from "./support/workspace";

/*
 * The in-app assistant, bring your own key, against the scripted fake provider
 * (tests/fake-provider/server.mjs, started by playwright.config.ts).
 */

const KEY = "test-key-12345678";

async function connect(page: Page, opened?: Locator) {
  const dialog = opened ?? (await openSettings(page));
  await dialog.getByRole("tab", { name: "AI chat" }).click();
  await dialog.getByLabel("Base URL", { exact: true }).fill(FAKE_AI_URL);
  await dialog.getByLabel("API key", { exact: true }).fill(KEY);
  await dialog.getByRole("button", { name: "Test connection" }).click();
  await expect(dialog.getByRole("status")).toContainText("Connected. 1 models available.");
  await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("fake-model");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Saved.");
  // The key is never shown again: the field is empty and says which key is kept.
  await expect(dialog.getByLabel("API key", { exact: true })).toHaveValue("");
  await expect(dialog.getByLabel("API key", { exact: true })).toHaveAttribute("placeholder", /••••5678/);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

async function openAssistant(page: Page) {
  await runCommand(page, "Ask the assistant");
  return page.locator("#right-panel");
}

test("without a key the panel points to Settings → AI, and is ready once a key is saved", async ({ page, account }) => {
  void account;
  await openVault(page);
  const panel = await openAssistant(page);
  await expect(panel.getByRole("heading", { name: "Bring your own key" })).toBeVisible();
  await panel.getByRole("button", { name: "Open Settings → AI" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByRole("tab", { name: "AI chat" })).toHaveAttribute("aria-selected", "true");
  await connect(page, dialog);
  // No reload: saving tells the open panel.
  await expect(panel.getByLabel("Message the assistant")).toBeVisible();
});

test("chat streams a reply, and a proposed edit is applied only after review", async ({ page, api }) => {
  test.skip(isPhone(page), "desktop flow; the phone drawer is covered by the smoke project below");
  await api.createNote("Plan", "line one");
  await openVault(page);
  await openNote(page, "Plan");
  await connect(page);
  const panel = await openAssistant(page);
  await expect(panel.getByText("Plan", { exact: true })).toBeVisible(); // the open note, offered as context

  const input = panel.getByLabel("Message the assistant");
  await input.fill("hello there");
  await input.press("Enter");
  await expect(panel.getByText("Hello! You said: hello there. I can see your open note.")).toBeVisible();

  await input.fill("APPEND Plan");
  await panel.getByRole("button", { name: "Send" }).click();
  const card = panel.getByRole("region", { name: /Proposed change: Addition Plan/ });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Added by the assistant.");
  // Nothing written yet.
  expect((await api.noteByPath("Plan"))?.content).toBe("line one");

  await card.getByRole("button", { name: "Apply" }).click();
  await expect(card.getByTestId("proposal-status")).toHaveText("Applied");
  await expect.poll(async () => (await api.noteByPath("Plan"))?.content).toBe("line one\nAdded by the assistant.");
  await expect(page.locator(".cm-content")).toContainText("Added by the assistant.");

  const { violations } = await new AxeBuilder({ page })
    .include("#right-panel")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
});

test("a proposed note can be discarded @smoke", async ({ page, api }) => {
  await openVault(page);
  await connect(page);
  const panel = await openAssistant(page);
  const input = panel.getByLabel("Message the assistant");
  await input.fill("PROPOSE a note");
  await panel.getByRole("button", { name: "Send" }).click();
  const card = panel.getByRole("region", { name: /Proposed change: New note AI\/Drafted/ });
  await expect(card).toContainText("Hello from the assistant.");
  await card.getByRole("button", { name: "Discard" }).click();
  await expect(card.getByTestId("proposal-status")).toHaveText("Discarded");
  expect(await api.noteByPath("AI/Drafted")).toBeUndefined();
});
