import { OAUTH_LIMITS } from "./config";

/*
 * What an anonymous client may register at /api/auth/oauth2/register (RFC 7591). Registration is
 * open, because MCP clients register themselves before anyone has signed in, so everything the
 * registrant chooses is untrusted: the name shown on the consent page, the redirect URIs, any URL.
 * Better Auth checks the shape and ignores fields it does not know (RFC 7591 section 2); this adds
 * the limits it does not have, and refuses every field that would make the server fetch a URL of
 * the registrant's choosing (jwks_uri, backchannel logout), sign tokens /api/mcp cannot take (DPoP,
 * pairwise subjects) or skip a check. Pure: src/lib/auth.ts runs it in a before-hook.
 */

/** Registration fields an anonymous client may not set. */
const REFUSED = new Set([
  "jwks",
  "jwks_uri",
  "software_statement",
  "backchannel_logout_uri",
  "backchannel_logout_session_required",
  "post_logout_redirect_uris",
  "skip_consent",
  "require_pkce",
  "disabled",
  "client_id",
  "client_secret",
]);

const AUTH_METHODS = new Set(["none", "client_secret_basic", "client_secret_post"]);
const GRANT_TYPES = new Set(["authorization_code", "refresh_token"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** C0/C1 controls and bidirectional overrides would hide or reorder what the consent page shows. */
const UNSHOWABLE = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export type RegistrationCheck = { ok: true } | { ok: false; description: string };

const fail = (description: string): RegistrationCheck => ({ ok: false, description });

/**
 * A redirect URI a registrant may use: https anywhere, or http on a loopback host for a client
 * running on the user's own machine (RFC 8252 section 7.3). No credentials, no fragment.
 */
export function allowedRedirectUri(value: unknown): boolean {
  if (typeof value !== "string" || value.length > OAUTH_LIMITS.urlLength) return false;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash || value.includes("#")) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && LOOPBACK.has(u.hostname);
}

function httpsUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.length > OAUTH_LIMITS.urlLength) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** Checks a registration request body. */
export function checkRegistration(body: unknown): RegistrationCheck {
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("The registration must be a JSON object");
  const b = body as Record<string, unknown>;
  for (const key of Object.keys(b)) if (REFUSED.has(key)) return fail(`${key} is not accepted`);
  if (b.dpop_bound_access_tokens === true) return fail("DPoP-bound access tokens are not supported");
  if (b.subject_type !== undefined && b.subject_type !== "public") return fail("subject_type must be public");

  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0) return fail("redirect_uris is required");
  if (uris.length > OAUTH_LIMITS.redirectUris) return fail(`At most ${OAUTH_LIMITS.redirectUris} redirect_uris`);
  if (!uris.every(allowedRedirectUri)) return fail("A redirect URI must use https, or http on localhost");

  const name = b.client_name;
  if (name !== undefined) {
    if (typeof name !== "string" || !name.trim()) return fail("client_name must be text");
    if (name.length > OAUTH_LIMITS.clientNameLength) return fail(`client_name has at most ${OAUTH_LIMITS.clientNameLength} characters`);
    if (UNSHOWABLE.test(name)) return fail("client_name has characters that cannot be shown");
  }
  for (const key of ["client_uri", "logo_uri", "tos_uri", "policy_uri"] as const)
    if (b[key] !== undefined && !httpsUrl(b[key])) return fail(`${key} must be an https URL`);
  for (const key of ["software_id", "software_version", "scope"] as const) {
    const v = b[key];
    if (v !== undefined && (typeof v !== "string" || v.length > 200)) return fail(`${key} is too long`);
  }
  if (b.contacts !== undefined) {
    const c = b.contacts;
    if (!Array.isArray(c) || c.length > 5 || !c.every((x) => typeof x === "string" && x.length <= 320))
      return fail("contacts has at most 5 short entries");
  }

  const method = b.token_endpoint_auth_method;
  if (method !== undefined && !(typeof method === "string" && AUTH_METHODS.has(method)))
    return fail("token_endpoint_auth_method must be none, client_secret_basic or client_secret_post");
  const grants = b.grant_types;
  if (grants !== undefined && !(Array.isArray(grants) && grants.every((g) => typeof g === "string" && GRANT_TYPES.has(g))))
    return fail("grant_types may hold authorization_code and refresh_token only");
  return { ok: true };
}
