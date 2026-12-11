import { publicOrigin } from "@/lib/public-origin";

/*
 * OAuth for the MCP endpoint: the identifiers every part agrees on. The app is the authorization
 * server (Better Auth with @better-auth/mcp, mounted at /api/auth) and /api/mcp is the one protected
 * resource. Both are read from BETTER_AUTH_URL when a request arrives (src/lib/public-origin.ts), so
 * a Docker image built without .env never bakes localhost into them.
 */

/** Paths, relative to the public origin. */
export const OAUTH_PATHS = {
  /** Better Auth's base path, which is also the issuer path. */
  issuer: "/api/auth",
  resource: "/api/mcp",
  protectedResourceMetadata: "/.well-known/oauth-protected-resource",
  login: "/login",
  consent: "/oauth/consent",
} as const;

/**
 * Scopes the provider knows. Neither says anything about the vault: the vault and the access level
 * (read or write) are what the user picks on the consent page, kept in oauth_vault_grant. `openid`
 * yields only the user id (`sub`), never a name or email; `offline_access` yields the refresh token
 * that keeps a client connected. A request for any other scope has it dropped, not refused
 * (filterScopes), because some MCP clients ask for scopes of their own.
 */
export const OAUTH_SCOPES = ["openid", "offline_access"] as const;

export const OAUTH_LIMITS = {
  /** Access token lifetime: the client refreshes it with its refresh token. */
  accessTokenSeconds: 60 * 60,
  /** Refresh token lifetime; each refresh starts a new window, so an active client stays connected. */
  refreshTokenSeconds: 30 * 24 * 60 * 60,
  /** Dynamic registrations per client address per hour (Better Auth's rate limiter, production only). */
  registrationsPerHourPerIp: 10,
  /** Dynamic registrations per hour across every address: a cap no address rotation gets past. */
  registrationsPerHour: 100,
  /** A registered client nobody consented to within this many days is deleted. */
  unusedClientDays: 7,
  /** Bytes of a request body sent to an /api/auth/oauth2/* endpoint. */
  bodyBytes: 16 * 1024,
  /** Characters of a client name. */
  clientNameLength: 100,
  /** Characters of any URL in a registration. */
  urlLength: 2048,
  /** Redirect URIs of one client. */
  redirectUris: 5,
  /** Consents per user per hour (POST /api/oauth/consent). */
  consentsPerHour: 60,
  /** lastUsedAt is written at most this often per grant, as for API tokens. */
  lastUsedEveryMs: 60_000,
} as const;

/** The public origin without a trailing slash, e.g. https://nexus.example.com. */
export function oauthOrigin(): string {
  return publicOrigin().origin;
}

/** The authorization server's issuer: Better Auth's base URL. */
export function oauthIssuer(): string {
  return oauthOrigin() + OAUTH_PATHS.issuer;
}

/** The protected resource, the `aud` of every access token /api/mcp accepts. */
export function mcpResource(): string {
  return oauthOrigin() + OAUTH_PATHS.resource;
}

/** Where a client finds the protected resource metadata (RFC 9728), named in every 401. */
export function protectedResourceMetadataUrl(): string {
  return oauthOrigin() + OAUTH_PATHS.protectedResourceMetadata;
}

/** RFC 9728 protected resource metadata for /api/mcp. No DPoP: /api/mcp takes bearer tokens only. */
export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [oauthIssuer()],
    bearer_methods_supported: ["header"],
    resource_name: "Nexus",
  };
}

/**
 * The requested scopes the provider knows, space-separated, or undefined when none is left (the
 * provider then applies the client's defaults, which include `offline_access`).
 */
export function filterScopes(scope: unknown): string | undefined {
  if (typeof scope !== "string") return undefined;
  const known = new Set<string>(OAUTH_SCOPES);
  const kept = [...new Set(scope.split(" ").filter((s) => known.has(s)))];
  return kept.length ? kept.join(" ") : undefined;
}
