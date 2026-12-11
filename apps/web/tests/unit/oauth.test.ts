import { afterEach, describe, expect, it } from "vitest";
import { OAUTH_LIMITS, filterScopes, mcpResource, oauthIssuer, protectedResourceMetadata } from "@/lib/oauth/config";
import { allowedRedirectUri, checkRegistration } from "@/lib/oauth/registration";

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

describe("OAuth identifiers", () => {
  const saved = process.env.BETTER_AUTH_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = saved;
  });

  it("derive the issuer, the resource and the metadata from BETTER_AUTH_URL at call time", () => {
    process.env.BETTER_AUTH_URL = "https://notes.example.com/some/path";
    expect(oauthIssuer()).toBe("https://notes.example.com/api/auth");
    expect(mcpResource()).toBe("https://notes.example.com/api/mcp");
    expect(protectedResourceMetadata()).toEqual({
      resource: "https://notes.example.com/api/mcp",
      authorization_servers: ["https://notes.example.com/api/auth"],
      bearer_methods_supported: ["header"],
      resource_name: "Nexus",
    });
  });
});

describe("filterScopes", () => {
  it("keeps the scopes the provider knows and drops the rest", () => {
    expect(filterScopes("openid claudeai offline_access openid")).toBe("openid offline_access");
    expect(filterScopes("claudeai profile email")).toBeUndefined();
    expect(filterScopes(undefined)).toBeUndefined();
    expect(filterScopes(42)).toBeUndefined();
  });
});

describe("redirect URIs a registrant may use", () => {
  it("are https, or http on a loopback host", () => {
    expect(allowedRedirectUri(CALLBACK)).toBe(true);
    expect(allowedRedirectUri("http://localhost:33418/callback")).toBe(true);
    expect(allowedRedirectUri("http://127.0.0.1/cb")).toBe(true);
    expect(allowedRedirectUri("http://[::1]:8080/cb")).toBe(true);
    expect(allowedRedirectUri("http://example.com/cb")).toBe(false);
    expect(allowedRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe(false);
    expect(allowedRedirectUri("https://user:pw@example.com/cb")).toBe(false);
    expect(allowedRedirectUri("https://example.com/cb#frag")).toBe(false);
    expect(allowedRedirectUri("javascript:alert(1)")).toBe(false);
    expect(allowedRedirectUri(`https://example.com/${"a".repeat(OAUTH_LIMITS.urlLength)}`)).toBe(false);
  });
});

describe("checkRegistration", () => {
  const ok = { client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" };

  it("accepts what MCP clients send, ignoring fields it does not know", () => {
    expect(checkRegistration(ok)).toEqual({ ok: true });
    expect(
      checkRegistration({
        ...ok,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope: "claudeai",
        client_uri: "https://claude.ai",
        some_extension: true,
      }),
    ).toEqual({ ok: true });
  });

  it("refuses fields that make the server fetch URLs, weaken checks or that /api/mcp cannot serve", () => {
    for (const extra of [
      { jwks_uri: "https://evil.example/jwks" },
      { jwks: { keys: [] } },
      { software_statement: "x.y.z" },
      { backchannel_logout_uri: "https://evil.example/logout" },
      { post_logout_redirect_uris: [CALLBACK] },
      { skip_consent: true },
      { require_pkce: false },
      { dpop_bound_access_tokens: true },
      { subject_type: "pairwise" },
      { token_endpoint_auth_method: "private_key_jwt" },
      { grant_types: ["client_credentials"] },
    ])
      expect(checkRegistration({ ...ok, ...extra }).ok, JSON.stringify(extra)).toBe(false);
  });

  it("caps names, URLs and lists, and refuses names that cannot be shown", () => {
    expect(checkRegistration({ ...ok, client_name: "x".repeat(OAUTH_LIMITS.clientNameLength + 1) }).ok).toBe(false);
    expect(checkRegistration({ ...ok, client_name: "Claude‮gnp.exe" }).ok).toBe(false);
    expect(checkRegistration({ ...ok, client_name: "   " }).ok).toBe(false);
    expect(checkRegistration({ ...ok, logo_uri: "http://evil.example/logo.png" }).ok).toBe(false);
    expect(checkRegistration({ ...ok, redirect_uris: Array.from({ length: OAUTH_LIMITS.redirectUris + 1 }, (_, i) => `${CALLBACK}?n=${i}`) }).ok).toBe(false);
    expect(checkRegistration({ ...ok, redirect_uris: [] }).ok).toBe(false);
    expect(checkRegistration({ ...ok, redirect_uris: undefined }).ok).toBe(false);
    expect(checkRegistration({ ...ok, contacts: Array.from({ length: 6 }, () => "a@b.c") }).ok).toBe(false);
    expect(checkRegistration(null).ok).toBe(false);
    expect(checkRegistration([ok]).ok).toBe(false);
  });
});
