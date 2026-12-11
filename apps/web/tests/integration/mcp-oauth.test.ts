import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { db } from "@/db";
import { jwks, note, oauthClient, oauthRefreshToken, oauthVaultGrant, user, vault } from "@/db/schema";
import { createToken } from "@/lib/api-tokens";
import { createNote } from "@/lib/notes";
import { describeDb } from "./fixtures";

/*
 * OAuth for /api/mcp end to end, in process: discovery, dynamic registration, authorize with
 * sign-in and consent, the code exchange with PKCE, MCP calls with the access token, refresh,
 * revocation. Requests go to the route modules (Better Auth's handler, the discovery routes and
 * /api/mcp); the consent answer goes through answerConsent, what POST /api/oauth/consent calls.
 */

const ORIGIN = "http://localhost:3000";
const RESOURCE = `${ORIGIN}/api/mcp`;
const ISSUER = `${ORIGIN}/api/auth`;
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const emails: string[] = [];
let ipSeq = 0;

async function authRoute() {
  return import("@/app/api/auth/[...all]/route");
}

/** A request to Better Auth through its Next route (the body limit included). */
async function auth(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  const r = await authRoute();
  const req = new Request(`${ORIGIN}/api/auth${path}`, {
    ...init,
    headers: { "x-forwarded-for": `10.9.0.${++ipSeq}`, ...init.headers },
  });
  return init.method === "POST" ? r.POST(req) : r.GET(req);
}

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const form = (body: Record<string, string>) => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(body).toString(),
});

/** The `name=value` pairs of a Set-Cookie header, as a Cookie request header. */
const cookieHeader = (setCookie: string) =>
  setCookie
    .split(/,(?=\s*[^;,=\s]+=)/)
    .map((c) => c.split(";")[0].trim())
    .join("; ");

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function register(body: Record<string, unknown>) {
  const res = await auth("/oauth2/register", json(body));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function authorizeUrl(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    state: "st-1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
    ...extra,
  });
  // An empty value leaves the parameter out.
  for (const [k, v] of [...q]) if (!v) q.delete(k);
  return `/oauth2/authorize?${q}`;
}

/** The location of a redirect, as a URL (relative ones against the app's origin). */
const locationOf = (res: Response) => new URL(res.headers.get("location") ?? "", ORIGIN);

/** /api/mcp served from its route module. */
async function mcpFetch(input: string | URL | Request, init?: RequestInit) {
  const route = await import("@/app/api/mcp/route");
  const r = new Request(input, init);
  const headers = new Headers(r.headers);
  headers.set("x-forwarded-for", `10.8.0.${++ipSeq}`);
  const req = new Request(r, { headers });
  return req.method === "POST" ? route.POST(req) : req.method === "GET" ? route.GET(req) : route.DELETE(req);
}

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
});

async function connect(token: string) {
  const client = new Client({ name: "vitest-oauth", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
    fetch: mcpFetch,
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  clients.push(client);
  return client;
}

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
};
const rawMcp = (token: string) =>
  mcpFetch(RESOURCE, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify(INIT),
  });

describeDb("OAuth for the MCP endpoint", () => {
  const email = `vitest-oauth-${randomUUID()}@example.test`;
  const password = "oauth password 1";
  let userId = "";
  let cookie = "";
  let vaultA = "";
  let vaultB = "";
  let clientId = "";

  beforeAll(async () => {
    process.env.NEXUS_ALLOW_SIGNUP = "true";
    process.env.BETTER_AUTH_URL = ORIGIN;
    process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("base64");
    // Signing keys are encrypted with the secret, which is random per run here: start without any.
    await db.delete(jwks);
    emails.push(email);
    expect((await auth("/sign-up/email", json({ email, password, name: "Vitest" }))).status).toBe(200);
    const signedIn = await auth("/sign-in/email", json({ email, password }));
    expect(signedIn.status).toBe(200);
    cookie = cookieHeader(signedIn.headers.get("set-cookie") ?? "");
    [{ id: userId }] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    [{ id: vaultA }] = await db.insert(vault).values({ ownerId: userId, name: "Vault A" }).returning({ id: vault.id });
    [{ id: vaultB }] = await db.insert(vault).values({ ownerId: userId, name: "Vault B" }).returning({ id: vault.id });
    await createNote(vaultA, "Inbox/Hello", "# Hello\n\nFrom vault A.\n");
    await createNote(vaultB, "Private/B", "# B\n\nOnly in B.\n");
  });

  afterAll(async () => {
    if (clientId) await db.delete(oauthClient).where(eq(oauthClient.clientId, clientId));
    if (emails.length) await db.delete(user).where(inArray(user.email, emails));
  });

  /* ---------------------------- discovery ---------------------------- */

  it("serves protected resource metadata at the root and the resource path", async () => {
    for (const mod of [
      await import("@/app/.well-known/oauth-protected-resource/route"),
      await import("@/app/.well-known/oauth-protected-resource/api/mcp/route"),
    ]) {
      const res = await mod.GET(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`));
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(await res.json()).toEqual({
        resource: RESOURCE,
        authorization_servers: [ISSUER],
        bearer_methods_supported: ["header"],
        resource_name: "Nexus",
      });
    }
  });

  it("never hands a session a JWT signed with the token key (the JWT plugin's /token is off)", async () => {
    const res = await auth("/token", { headers: { cookie } });
    expect(res.status).toBe(404);
    const session = await auth("/get-session", { headers: { cookie } });
    expect(session.headers.get("set-auth-jwt")).toBeNull();
  });

  it("serves authorization server metadata with registration, PKCE S256 and only known scopes", async () => {
    for (const mod of [
      await import("@/app/.well-known/oauth-authorization-server/route"),
      await import("@/app/.well-known/oauth-authorization-server/api/auth/route"),
    ]) {
      const res = await mod.GET(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`));
      expect(res.status).toBe(200);
      const m = (await res.json()) as Record<string, unknown>;
      expect(m.issuer).toBe(ISSUER);
      expect(m.authorization_endpoint).toBe(`${ISSUER}/oauth2/authorize`);
      expect(m.token_endpoint).toBe(`${ISSUER}/oauth2/token`);
      expect(m.registration_endpoint).toBe(`${ISSUER}/oauth2/register`);
      expect(m.code_challenge_methods_supported).toEqual(["S256"]);
      expect(m.scopes_supported).toEqual(["openid", "offline_access"]);
      expect(m.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
      expect(m.dpop_signing_alg_values_supported).toBeUndefined();
    }
  });

  /* --------------------------- registration -------------------------- */

  it("refuses registrations outside the limits", async () => {
    const base = { client_name: "Bad", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" };
    const cases: Record<string, unknown>[] = [
      { ...base, redirect_uris: ["http://evil.example/cb"] },
      { ...base, redirect_uris: ["cursor://callback"] },
      { ...base, redirect_uris: [] },
      { ...base, client_name: "x".repeat(101) },
      { ...base, client_name: "Claude‮evil" },
      { ...base, jwks_uri: "https://evil.example/jwks" },
      { ...base, backchannel_logout_uri: "https://evil.example/logout" },
      { ...base, token_endpoint_auth_method: "private_key_jwt" },
      { ...base, grant_types: ["client_credentials"] },
      { ...base, dpop_bound_access_tokens: true },
      { ...base, logo_uri: "http://evil.example/logo.png" },
    ];
    for (const body of cases) {
      const r = await register(body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toBe("invalid_client_metadata");
    }
    const big = await auth("/oauth2/register", json({ ...base, client_uri: `https://x.example/${"a".repeat(20_000)}` }));
    expect(big.status).toBe(413);
  });

  it("registers a public MCP client, dropping scopes it does not know", async () => {
    const r = await register({
      client_name: "Claude",
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: "claudeai",
    });
    expect(r.status).toBe(201);
    clientId = String(r.body.client_id);
    expect(clientId).toBeTruthy();
    expect(r.body.client_secret).toBeUndefined();
  });

  /* ------------------------ authorize and consent ---------------------- */

  /** Runs authorize → (sign-in) → consent and returns the redirect back to the client. */
  async function authorizeAndConsent(answer: { accept: boolean; vaultId?: string; scope?: "read" | "write" }, extra: Record<string, string> = {}) {
    const { verifier, challenge } = pkce();
    const res = await auth(authorizeUrl(clientId, challenge, { scope: "claudeai openid offline_access", ...extra }), {
      headers: { cookie },
    });
    expect(res.status).toBe(302);
    const consentPage = locationOf(res);
    // Every authorization asks: the consent page is where the vault is chosen.
    expect(consentPage.pathname).toBe("/oauth/consent");
    const { answerConsent } = await import("@/lib/oauth/consent");
    const next = await answerConsent(userId, new Headers({ cookie }), { oauthQuery: consentPage.search, ...answer });
    return { back: new URL(next.url), verifier };
  }

  async function exchange(code: string, verifier: string) {
    const res = await auth(
      "/oauth2/token",
      form({ grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: verifier, resource: RESOURCE }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  }

  it("sends a signed-out user to the login page with the request signed, then on to consent", async () => {
    const { challenge } = pkce();
    const res = await auth(authorizeUrl(clientId, challenge));
    expect(res.status).toBe(302);
    const login = locationOf(res);
    expect(login.pathname).toBe("/login");
    expect(login.searchParams.get("sig")).toBeTruthy();
    expect(login.searchParams.get("prompt")).toBe("consent");
    // The login form posts the signed query with the credentials; Better Auth continues to consent.
    const signedIn = await auth("/sign-in/email", json({ email, password, oauth_query: login.search.slice(1) }));
    expect(signedIn.status).toBe(200);
    const body = (await signedIn.json()) as { redirect?: boolean; url?: string };
    expect(body.redirect).toBe(true);
    expect(new URL(body.url ?? "", ORIGIN).pathname).toBe("/oauth/consent");
  });

  it("requires PKCE and a registered redirect URI", async () => {
    const noPkce = await auth(`/oauth2/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, resource: RESOURCE })}`, { headers: { cookie } });
    expect(locationOf(noPkce).searchParams.get("error")).toBe("invalid_request");
    const { challenge } = pkce();
    const wrong = await auth(authorizeUrl(clientId, challenge, { redirect_uri: "https://evil.example/cb" }), { headers: { cookie } });
    // Never sent to an unregistered URI: the error goes to the server's own error page.
    expect(locationOf(wrong).host).not.toBe("evil.example");
  });

  it("denies: the client gets access_denied and no grant is recorded", async () => {
    const { back } = await authorizeAndConsent({ accept: false });
    expect(back.origin + back.pathname).toBe(CALLBACK);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("st-1");
    const grants = await db.select().from(oauthVaultGrant).where(eq(oauthVaultGrant.userId, userId));
    expect(grants).toHaveLength(0);
  });

  it("refuses a consent for a vault that is not the user's, or with a changed request", async () => {
    const { answerConsent } = await import("@/lib/oauth/consent");
    const { challenge } = pkce();
    const res = await auth(authorizeUrl(clientId, challenge), { headers: { cookie } });
    const q = locationOf(res).search;
    const [{ id: foreignVault }] = await db.insert(vault).values({ ownerId: userId, name: "tmp" }).returning({ id: vault.id });
    await db.delete(vault).where(eq(vault.id, foreignVault));
    await expect(answerConsent(userId, new Headers({ cookie }), { oauthQuery: q, accept: true, vaultId: foreignVault, scope: "read" })).rejects.toMatchObject({ status: 404 });
    const tampered = q.replace(encodeURIComponent(CALLBACK), encodeURIComponent("https://evil.example/cb"));
    await expect(answerConsent(userId, new Headers({ cookie }), { oauthQuery: tampered, accept: true, vaultId: vaultA, scope: "read" })).rejects.toMatchObject({ status: 400 });
  });

  /* ------------------------- tokens and /api/mcp ------------------------- */

  let readAccess = "";
  let readRefresh = "";

  it("trades the code for a JWT access token bound to /api/mcp and a refresh token, PKCE checked", async () => {
    const { back } = await authorizeAndConsent({ accept: true, vaultId: vaultA, scope: "read" });
    expect(back.searchParams.get("iss")).toBe(ISSUER);
    expect(back.searchParams.get("state")).toBe("st-1");
    const code = back.searchParams.get("code")!;
    expect(code).toBeTruthy();
    // The wrong verifier is refused (and the code is not usable afterwards either: start again).
    expect((await exchange(code, pkce().verifier)).status).toBe(400);
    const again = await authorizeAndConsent({ accept: true, vaultId: vaultA, scope: "read" });
    const goodCode = again.back.searchParams.get("code")!;
    const t = await exchange(goodCode, again.verifier);
    expect(t.status).toBe(200);
    expect(t.body.token_type?.toLowerCase()).toBe("bearer");
    expect(t.body.access_token.split(".")).toHaveLength(3);
    expect(t.body.refresh_token).toBeTruthy();
    const claims = JSON.parse(Buffer.from(t.body.access_token.split(".")[1], "base64url").toString());
    expect(claims).toMatchObject({ iss: ISSUER, sub: userId, azp: clientId });
    expect([claims.aud].flat()).toContain(RESOURCE);
    readAccess = t.body.access_token;
    readRefresh = t.body.refresh_token;
  });

  it("serves MCP with the access token: the chosen vault only, and no writes at read access", async () => {
    const c = await connect(readAccess);
    const list = await c.callTool({ name: "list_notes", arguments: {} });
    const text = JSON.stringify(list);
    expect(text).toContain("Inbox/Hello");
    expect(text).not.toContain("Private/B");
    const write = await c.callTool({ name: "create_note", arguments: { path: "Inbox/From OAuth", content: "x" } });
    expect(write.isError).toBe(true);
    expect(await db.select().from(note).where(and(eq(note.vaultId, vaultA), eq(note.path, "Inbox/From OAuth")))).toHaveLength(0);
  });

  it("refuses a DPoP proof at the token endpoint", async () => {
    const res = await auth("/oauth2/token", {
      ...form({ grant_type: "refresh_token", refresh_token: readRefresh, client_id: clientId, resource: RESOURCE }),
      headers: { "content-type": "application/x-www-form-urlencoded", dpop: "eyJ0eXAiOiJkcG9wK2p3dCJ9.e30.sig" },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toBe("invalid_dpop_proof");
  });

  it("refreshes with a rotated refresh token", async () => {
    const res = await auth("/oauth2/token", form({ grant_type: "refresh_token", refresh_token: readRefresh, client_id: clientId, resource: RESOURCE, scope: "claudeai" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, string>;
    expect(body.access_token.split(".")).toHaveLength(3);
    expect(body.refresh_token).toBeTruthy();
    expect(body.refresh_token).not.toBe(readRefresh);
    expect((await rawMcp(body.access_token)).status).toBe(200);
    readAccess = body.access_token;
    readRefresh = body.refresh_token;
  });

  // Every consent moves the grant on (grantedAt), so tests holding an older access token run before this.
  it("a code works once: using it again also revokes the refresh token it gave", async () => {
    const { back, verifier } = await authorizeAndConsent({ accept: true, vaultId: vaultA, scope: "read" });
    const code = back.searchParams.get("code")!;
    const first = await exchange(code, verifier);
    expect(first.status).toBe(200);
    expect((await exchange(code, verifier)).status).toBe(400);
    const refresh = await auth("/oauth2/token", form({ grant_type: "refresh_token", refresh_token: first.body.refresh_token, client_id: clientId, resource: RESOURCE }));
    expect(refresh.status).toBe(400);
  });

  it("re-consent to another vault with write access applies to new tokens only", async () => {
    // A token issued before the new consent is refused once the grant moves on.
    await db.update(oauthVaultGrant).set({ grantedAt: new Date(Date.now() + 2000) }).where(eq(oauthVaultGrant.userId, userId));
    expect((await rawMcp(readAccess)).status).toBe(401);
    const { back, verifier } = await authorizeAndConsent({ accept: true, vaultId: vaultB, scope: "write" });
    await db.update(oauthVaultGrant).set({ grantedAt: new Date(Date.now() - 2000) }).where(eq(oauthVaultGrant.userId, userId));
    const t = await exchange(back.searchParams.get("code")!, verifier);
    expect(t.status).toBe(200);
    const c = await connect(t.body.access_token);
    const created = await c.callTool({ name: "create_note", arguments: { path: "Inbox/From OAuth", content: "hello" } });
    expect(created.isError).not.toBe(true);
    expect(await db.select().from(note).where(and(eq(note.vaultId, vaultB), eq(note.path, "Inbox/From OAuth")))).toHaveLength(1);
    readAccess = t.body.access_token;
    readRefresh = t.body.refresh_token;
  });

  it("refuses JWTs that are not access tokens for /api/mcp, and opaque tokens", async () => {
    const { getAuth } = await import("@/lib/auth");
    const api = getAuth().api as unknown as { signJWT: (a: { body: { payload: Record<string, unknown> } }) => Promise<{ token: string }> };
    const now = Math.floor(Date.now() / 1000);
    const forged = await api.signJWT({ body: { payload: { sub: userId, azp: clientId, aud: RESOURCE, iss: ISSUER, iat: now, exp: now + 600 } } });
    const r = await rawMcp(forged.token);
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain('error="invalid_token"');
    // No resource named anywhere: the provider issues an opaque token, which /api/mcp does not take.
    const { back, verifier } = await authorizeAndConsent({ accept: true, vaultId: vaultB, scope: "write" }, { resource: "" });
    const res = await auth(
      "/oauth2/token",
      form({ grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: CALLBACK, client_id: clientId, code_verifier: verifier }),
    );
    expect(res.status).toBe(200);
    const opaque = ((await res.json()) as Record<string, string>).access_token;
    expect(opaque.split(".")).not.toHaveLength(3);
    expect((await rawMcp(opaque)).status).toBe(401);
    // Personal tokens keep working next to OAuth.
    const personal = await createToken(userId, vaultA, { name: "still works", scope: "read" });
    expect((await rawMcp(personal.token)).status).toBe(200);
  });

  /* ------------------------------ revoke ------------------------------ */

  it("lists the connection and disconnects it at once: access and refresh tokens stop working", async () => {
    const { listGrants, revokeGrant } = await import("@/lib/oauth/grants");
    const listed = await listGrants(userId);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ clientName: "Claude", redirectHost: "claude.ai", vaultName: "Vault B", scope: "write" });
    await revokeGrant(userId, listed[0].id);
    expect((await rawMcp(readAccess)).status).toBe(401);
    const res = await auth("/oauth2/token", form({ grant_type: "refresh_token", refresh_token: readRefresh, client_id: clientId, resource: RESOURCE }));
    expect(res.status).toBe(400);
    const live = await db
      .select()
      .from(oauthRefreshToken)
      .where(and(eq(oauthRefreshToken.userId, userId), eq(oauthRefreshToken.clientId, clientId)));
    expect(live.every((t) => t.revoked !== null)).toBe(true);
    await expect(revokeGrant(userId, listed[0].id)).rejects.toMatchObject({ status: 404 });
  });
});

