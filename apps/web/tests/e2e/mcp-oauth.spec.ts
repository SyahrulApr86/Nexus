import { createHash, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { test, expect, openVault } from "./support/fixtures";
import { BASE_URL } from "./support/env";
import { openSettings } from "./support/workspace";

/*
 * Connecting an MCP client by signing in (OAuth), the way Claude's custom connector does it: it
 * registers itself, sends the signed-in user to the consent page, gets a code at its callback (never
 * reached here: the browser's request is answered in the test), trades it for tokens with PKCE and
 * calls /api/mcp. Then Settings lists the app and Disconnect cuts it off.
 */

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

test("an MCP client connects by sign-in and consent, then is disconnected @smoke", async ({ page, api, request }) => {
  // `api` signs the browser in; `request` is the MCP client, with no cookies.
  const origin = new URL(BASE_URL).origin;
  const resource = `${origin}/api/mcp`;

  // Discovery from the 401, then registration.
  const probe = await request.post("/api/mcp", { data: {}, headers: { "X-Forwarded-For": "10.250.0.1" } });
  expect(probe.status()).toBe(401);
  expect(probe.headers()["www-authenticate"]).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource"`);
  const reg = await request.post("/api/auth/oauth2/register", {
    data: { client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };

  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: CALLBACK,
    state: "e2e-state",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource,
  });
  let callback = "";
  await page.route("https://claude.ai/**", (route) => {
    callback = route.request().url();
    return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Claude</title>" });
  });

  // Signed in already: straight to the consent page.
  await page.goto(`/api/auth/oauth2/authorize?${authorize}`);
  await expect(page).toHaveURL(/\/oauth\/consent\?/);
  await expect(page.getByRole("heading", { name: "Connect Claude to your vault?" })).toBeVisible();
  await expect(page.getByText("claude.ai").first()).toBeVisible();
  await expect(page.getByRole("radio", { name: /Read only/ })).toBeChecked();

  // Accessibility of the consent page, settled.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);

  await page.getByRole("radio", { name: /Read and write/ }).check();
  await page.getByRole("button", { name: "Allow access" }).click();
  await expect.poll(() => callback).not.toBe("");
  const back = new URL(callback);
  expect(back.searchParams.get("state")).toBe("e2e-state");
  const code = back.searchParams.get("code");
  expect(code).toBeTruthy();

  // Code for tokens, then an MCP call that writes.
  const tokenRes = await request.post("/api/auth/oauth2/token", {
    form: { grant_type: "authorization_code", code: code!, redirect_uri: CALLBACK, client_id, code_verifier: verifier, resource },
  });
  expect(tokenRes.status(), await tokenRes.text()).toBe(200);
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const call = (body: object) =>
    request.post("/api/mcp", {
      headers: { Authorization: `Bearer ${access_token}`, Accept: "application/json, text/event-stream", "X-Forwarded-For": "10.250.0.2" },
      data: body,
    });
  const created = await call({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "create_note", arguments: { path: "Inbox/From Claude", content: "Written through OAuth." } },
  });
  expect(created.status()).toBe(200);
  expect(await created.text()).not.toContain('"isError":true');
  expect((await api.noteByPath("Inbox/From Claude"))?.content).toBe("Written through OAuth.");

  // Settings lists the app; Disconnect cuts it off at once.
  await page.unroute("https://claude.ai/**");
  await openVault(page);
  const dialog = await openSettings(page);
  await dialog.getByRole("tab", { name: "AI assistants" }).click();
  await expect(dialog.getByText("Signs in through claude.ai")).toBeVisible();
  await dialog.getByRole("button", { name: "Disconnect Claude" }).click();
  await dialog.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(dialog.getByText("Claude disconnected.")).toBeVisible();
  expect((await call({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} })).status()).toBe(401);
});
