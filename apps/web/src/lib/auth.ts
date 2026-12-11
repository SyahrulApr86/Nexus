import "server-only";
import { mcp } from "@better-auth/mcp";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { jwt } from "better-auth/plugins";
import { getDb } from "@/db";
import * as schema from "@/db/schema";
import { OAUTH_LIMITS, OAUTH_PATHS, OAUTH_SCOPES, filterScopes, mcpResource } from "@/lib/oauth/config";
import { admitRegistration } from "@/lib/oauth/grants";
import { checkRegistration } from "@/lib/oauth/registration";
import { HttpError } from "@/lib/session";

/** Self-registration is off unless NEXUS_ALLOW_SIGNUP=true (turn it on to create the owner account). */
export function signupAllowed() {
  return process.env.NEXUS_ALLOW_SIGNUP === "true";
}

/**
 * Production must run on an https:// base URL: Better Auth derives the cookie Secure flag and
 * the __Secure- prefix from its scheme. http://localhost and http://127.0.0.1 stay allowed so
 * the prod profile can be tried locally.
 */
export function assertSecureBaseUrl(url = process.env.BETTER_AUTH_URL, env = process.env.NODE_ENV) {
  if (env !== "production") return;
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
  } catch {
    throw new Error("BETTER_AUTH_URL must be set to the public https:// origin of this app.");
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
    throw new Error("BETTER_AUTH_URL must use https:// in production.");
}

/**
 * Proxies whose X-Forwarded-For entries are skipped when looking for the client address
 * (comma-separated IPs or CIDRs, e.g. "127.0.0.1,::1,10.231.47.0/24"). Leave it unset when the
 * one reverse proxy overwrites X-Forwarded-For with the peer address (README, Deploy): then only a
 * single-value header is trusted. Either way the app port must not be reachable except through
 * that proxy, or a client can choose its own rate-limit key.
 */
export function trustedProxies(value = process.env.NEXUS_TRUSTED_PROXIES): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Origins the native app (apps/mobile) signs in from. Its fetch sends no Origin; the Expo client
 * sends `expo-origin: nexus://` instead, which nativeAppOrigin() below turns into the Origin that Better
 * Auth checks against this list. Only the app's own scheme: no exp:// in production.
 */
export const MOBILE_ORIGINS = ["nexus://"];

/**
 * The email-and-password half of `@better-auth/expo`'s server plugin: a request with no Origin
 * (React Native's fetch sends none) takes the `expo-origin` header the Expo client sends as its
 * Origin, so Better Auth checks it against trustedOrigins like any other. Kept here instead of
 * depending on that package, whose peer dependencies would pull the Expo SDK into the server's
 * production graph. Switch to the official plugin if social (OAuth) sign-in is ever added: its
 * authorization proxy is what that flow needs.
 */
export function nativeAppOrigin() {
  return {
    id: "native-app-origin",
    async onRequest(request: Request) {
      if (request.headers.get("origin")) return;
      const appOrigin = request.headers.get("expo-origin");
      if (!appOrigin) return;
      // Same as the official plugin: change the header in place when the headers are mutable (Next's
      // request), and only rebuild the request when they are not (new Request(request) fails there).
      try {
        request.headers.set("origin", appOrigin);
        return { request };
      } catch {
        const headers = new Headers(request.headers);
        headers.set("origin", appOrigin);
        return { request: new Request(request, { headers }) };
      }
    },
  } satisfies BetterAuthPlugin;
}

export function authOptions() {
  return {
    trustedOrigins: MOBILE_ORIGINS,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      disableSignUp: !signupAllowed(),
      // No session from sign-up: Better Auth then answers a registered email with the same 200 and
      // body shape as a new one (a synthetic user, token null) and still hashes the password, so the
      // endpoint cannot be used to check which emails have accounts. The new owner signs in next.
      autoSignIn: false,
    },
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["x-forwarded-for"],
        trustedProxies: trustedProxies(),
      },
    },
    // Better Auth enables this in production only; the rules below are stricter than its
    // defaults (3 per 10 s) for the two endpoints that hash a password.
    rateLimit: {
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60 * 60, max: 5 },
      },
    },
  };
}

/*
 * OAuth 2.1 for the MCP endpoint (feat/mcp-oauth). The app is the authorization server for one
 * resource, /api/mcp, so an MCP client (Claude, ChatGPT, Claude Code…) can connect with only the
 * endpoint's URL: it discovers the server (RFC 9728, RFC 8414), registers itself (RFC 7591), sends
 * the user to /login and the consent page, and gets a short-lived JWT access token bound to
 * /api/mcp plus a rotating refresh token (PKCE S256 always). The consent page records the vault and
 * access level (src/lib/oauth/grants.ts); /api/mcp checks both on every request.
 *
 * The JWT plugin holds the signing keys and serves /api/auth/jwks. Its /token route is off and its
 * set-auth-jwt header is never sent: a session JWT signed with the same key must not exist.
 */
export function oauthPlugins() {
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: OAUTH_PATHS.login,
      consentPage: OAUTH_PATHS.consent,
      resource: mcpResource(),
      scopes: [...OAUTH_SCOPES],
      // Open registration: MCP clients register before anyone signs in. Limits in onOAuthRequest.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // A client on the user's machine registers an http://localhost callback: register it as native.
      clientRegistrationDefaultApplicationType: "infer",
      // Users only: no client_credentials grant (and so no machine tokens without a user and a vault).
      grantTypes: ["authorization_code", "refresh_token"],
      accessTokenExpiresIn: OAUTH_LIMITS.accessTokenSeconds,
      refreshTokenExpiresIn: OAUTH_LIMITS.refreshTokenSeconds,
      // Nobody manages clients or resources through the API: they register themselves, and a user
      // disconnects one from Settings (src/lib/oauth/grants.ts).
      clientPrivileges: () => false,
      resourcePrivileges: () => false,
      rateLimit: { register: { window: 60 * 60, max: OAUTH_LIMITS.registrationsPerHourPerIp } },
    }),
  ];
}

/**
 * Runs before every Better Auth endpoint; acts on three OAuth ones.
 * - /oauth2/register: the registration limits (src/lib/oauth/registration.ts), then the hourly cap.
 * - /oauth2/authorize: unknown scopes are dropped rather than refused, and every authorization
 *   shows the consent page (prompt=consent) unless the client asked for no interaction at all: the
 *   vault and access level are chosen there, so they are always fresh and always the user's choice.
 * - /oauth2/token: unknown scopes dropped from a refresh request, and a DPoP proof refused: a
 *   DPoP-bound token would be useless at /api/mcp, which takes bearer tokens only and advertises no
 *   DPoP (src/lib/oauth/discovery.ts).
 * The query and body objects are the endpoint's own, so they are changed in place.
 */
export const onOAuthRequest = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/oauth2/register") {
    const check = checkRegistration(ctx.body);
    if (!check.ok) throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata", error_description: check.description });
    try {
      await admitRegistration();
    } catch (e) {
      if (e instanceof HttpError && e.status === 429)
        throw new APIError("TOO_MANY_REQUESTS", { error: "temporarily_unavailable", error_description: e.message });
      throw e;
    }
    const body = ctx.body as Record<string, unknown>;
    const scope = filterScopes(body.scope);
    if (scope) body.scope = scope;
    else delete body.scope;
    return;
  }
  if (ctx.path === "/oauth2/authorize") {
    const query = ctx.query as Record<string, unknown> | undefined;
    if (!query) return;
    if (query.scope !== undefined) {
      const scope = filterScopes(query.scope);
      if (scope) query.scope = scope;
      else delete query.scope;
    }
    // The client's own request only: Better Auth re-runs this endpoint internally after sign-in and
    // after consent, and those runs must go on to the code.
    const external = ctx.request ? new URL(ctx.request.url).pathname.endsWith("/oauth2/authorize") : false;
    if (external && query.prompt === undefined) query.prompt = "consent";
    return;
  }
  if (ctx.path === "/oauth2/token") {
    if (ctx.request?.headers.get("dpop"))
      throw new APIError("BAD_REQUEST", { error: "invalid_dpop_proof", error_description: "DPoP is not supported here" });
    const body = ctx.body as Record<string, unknown> | undefined;
    if (body?.grant_type === "refresh_token" && body.scope !== undefined) {
      const scope = filterScopes(body.scope);
      if (scope) body.scope = scope;
      else delete body.scope;
    }
  }
});

/** The Better Auth models in src/db/schema.ts, keyed by model name. */
const authSchema = {
  user: schema.user,
  session: schema.session,
  account: schema.account,
  verification: schema.verification,
  jwks: schema.jwks,
  oauthClient: schema.oauthClient,
  oauthResource: schema.oauthResource,
  oauthClientResource: schema.oauthClientResource,
  oauthRefreshToken: schema.oauthRefreshToken,
  oauthAccessToken: schema.oauthAccessToken,
  oauthConsent: schema.oauthConsent,
  oauthClientAssertion: schema.oauthClientAssertion,
};

function create() {
  assertSecureBaseUrl();
  return betterAuth({
    database: drizzleAdapter(getDb(), { provider: "pg", schema: authSchema }),
    ...authOptions(),
    // The JWT plugin's session-token route: see oauthPlugins.
    disabledPaths: ["/token"],
    hooks: { before: onOAuthRequest },
    plugins: [nativeAppOrigin(), ...oauthPlugins(), nextCookies()], // nextCookies must stay last
  });
}

let instance: ReturnType<typeof create> | undefined;

/** Built on first request, so secrets/DB are only required at runtime, not at build time. */
export function getAuth() {
  return (instance ??= create());
}
