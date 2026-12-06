import { test, expect, openVault, JSON_HEADERS } from "./support/fixtures";
import { editor, expectSaved, focusEditorEnd, openNote } from "./support/workspace";

/*
 * Live updates: a change made outside this tab (an AI agent through MCP, another device, the REST
 * API) shows up without a reload, through GET /api/vault/events.
 */

const tree = (page: import("@playwright/test").Page) => page.getByRole("tree", { name: "Notes and folders" });

/** One MCP tools/call through the HTTP endpoint, as Claude Code or Codex would send it. */
async function mcp(request: import("@playwright/test").APIRequestContext, token: string, name: string, args: Record<string, unknown>) {
  const res = await request.post("/api/mcp", {
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  expect(res.status(), await res.text()).toBe(200);
  return res.text();
}

test("notes created, edited, renamed and deleted elsewhere show up without a reload", async ({ page, api }) => {
  const stream = page.waitForResponse((r) => r.url().includes("/api/vault/events") && r.status() === 200);
  await openVault(page);
  // Proxies and Next's own compression must leave the stream unbuffered.
  const h = (await stream).headers();
  expect(h["content-type"]).toContain("text/event-stream");
  expect(h["cache-control"]).toContain("no-transform");
  expect(h["x-accel-buffering"]).toBe("no");
  expect(h["content-encoding"]).toBeUndefined();

  // Created by an AI agent through MCP.
  const tok = await page.request.post("/api/tokens", { headers: JSON_HEADERS, data: { name: "agent", scope: "write" } });
  expect(tok.status(), await tok.text()).toBe(201);
  const { token } = (await tok.json()) as { token: string };
  await mcp(page.request, token, "create_note", { path: "Agent notes", content: "# Agent notes\n\nWritten by an agent." });
  await expect(tree(page).getByRole("treeitem", { name: "Agent notes" })).toBeVisible({ timeout: 10_000 });

  // Open it, then the agent edits it: the open editor follows.
  await openNote(page, "Agent notes");
  await expect(editor(page, "Agent notes")).toContainText("Written by an agent.");
  const n = (await api.noteByPath("Agent notes"))!;
  await mcp(page.request, token, "update_note", {
    path: "Agent notes",
    content: "# Agent notes\n\nRevised by the agent.",
    baseUpdatedAt: n.updatedAt,
  });
  await expect(editor(page, "Agent notes")).toContainText("Revised by the agent.", { timeout: 10_000 });

  // Renamed elsewhere: the tree shows the new name.
  const res = await page.request.patch(`/api/notes/${n.id}`, { headers: JSON_HEADERS, data: { path: "Agent notes (final)" } });
  expect(res.ok(), await res.text()).toBe(true);
  await expect(tree(page).getByRole("treeitem", { name: "Agent notes (final)" })).toBeVisible({ timeout: 10_000 });
  await expect(tree(page).getByRole("treeitem", { name: "Agent notes", exact: true })).toHaveCount(0);

  // Deleted elsewhere: gone from the tree, and the open tab says so.
  const del = await page.request.delete(`/api/notes/${n.id}`, { headers: JSON_HEADERS });
  expect(del.ok(), await del.text()).toBe(true);
  await expect(tree(page).getByRole("treeitem", { name: "Agent notes (final)" })).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByText("This note no longer exists.", { exact: false })).toBeVisible({ timeout: 10_000 });
});

test("a remote change to a note with unsaved edits asks instead of overwriting them", async ({ page, api }) => {
  const n = await api.createNote("Shared draft", "first line");
  await openVault(page);
  await page.waitForResponse((r) => r.url().includes("/api/vault/events") && r.status() === 200);
  await openNote(page, "Shared draft");

  // Hold this tab's saves so its edit stays unsaved while the other change lands.
  let hold = true;
  await page.route(`**/api/notes/${n.id}`, async (route) => {
    if (hold && route.request().method() === "PATCH") return route.fulfill({ status: 503, body: "{}" });
    return route.fallback();
  });
  await focusEditorEnd(page, "Shared draft");
  await page.keyboard.type(" plus my local edit");

  const res = await page.request.patch(`/api/notes/${n.id}`, {
    headers: JSON_HEADERS,
    data: { content: "first line, changed on another device", baseUpdatedAt: n.updatedAt },
  });
  expect(res.ok(), await res.text()).toBe(true);
  hold = false;

  // The local text is kept, and the conflict choice appears right away.
  await expect(page.getByRole("button", { name: "Compare…" }).first()).toBeVisible({ timeout: 8_000 });
  await expect(editor(page, "Shared draft")).toContainText("plus my local edit");
});

test("an agent's edit right after this tab saved the same note still shows up", async ({ page, api }) => {
  const n = await api.createNote("Pairing", "start");
  await openVault(page);
  await page.waitForResponse((r) => r.url().includes("/api/vault/events") && r.status() === 200);
  await openNote(page, "Pairing");
  await focusEditorEnd(page, "Pairing");
  await page.keyboard.type(" and mine");
  await expectSaved(page);
  await expect.poll(async () => (await api.getNote(n.id)).content).toBe("start and mine");
  const saved = await api.getNote(n.id);
  // Within a second of this tab's own save: not mistaken for its echo.
  const res = await page.request.patch(`/api/notes/${n.id}`, {
    headers: JSON_HEADERS,
    data: { content: "start and mine, then the agent's line", baseUpdatedAt: saved.updatedAt },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await expect(editor(page, "Pairing")).toContainText("then the agent's line", { timeout: 10_000 });
});

test("a remote edit keeps the caret and focus where the reader was", async ({ page, api }) => {
  const n = await api.createNote("Caret", "alpha\nbeta\ngamma");
  await openVault(page);
  await page.waitForResponse((r) => r.url().includes("/api/vault/events") && r.status() === 200);
  await openNote(page, "Caret");
  const ed = editor(page, "Caret");
  await ed.getByText("beta").click();
  await page.keyboard.press("End");
  const res = await page.request.patch(`/api/notes/${n.id}`, {
    headers: JSON_HEADERS,
    data: { content: "alpha\nbeta\ngamma\ndelta from elsewhere", baseUpdatedAt: n.updatedAt },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await expect(ed).toContainText("delta from elsewhere", { timeout: 10_000 });
  // Still focused, caret still after "beta": typing lands there.
  await page.keyboard.type("!");
  await expect.poll(async () => (await api.getNote(n.id)).content, { timeout: 10_000 }).toBe("alpha\nbeta!\ngamma\ndelta from elsewhere");
});
