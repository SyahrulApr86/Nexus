import "server-only";
import { verifyJwsAccessToken } from "better-auth/oauth2";
import type { TokenPrincipal } from "@/lib/api-tokens";
import { getAuth } from "@/lib/auth";
import { mcpResource, oauthIssuer } from "./config";
import { grantPrincipal } from "./grants";

/*
 * Verifies an OAuth access token sent to /api/mcp. Only JWT access tokens (RFC 9068) are taken,
 * the kind the provider issues when the authorization request names /api/mcp as its `resource`,
 * which MCP clients must do (RFC 8707). Checked: the signature against the provider's own keys
 * (read in process, never fetched over the network), `iss`, `aud` equal to /api/mcp, `exp`, the
 * `at+jwt` type and the `azp` claim, which together refuse a token for another resource and any
 * other JWT signed with the same key. DPoP-bound tokens are refused: /api/mcp takes bearer tokens
 * only and does not advertise DPoP. Then the grant decides the vault and the access level
 * (src/lib/oauth/grants.ts). A token is never logged.
 */

/** Three base64url segments, and not absurdly long: anything else is not worth a signature check. */
const JWS_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_TOKEN_LENGTH = 4096;

/** Cache key for the signing keys: they are fetched in process once, then on an unknown `kid`. */
const JWKS_CACHE_KEY = {};

async function signingKeys() {
  return getAuth().api.getJwks();
}

/** The principal behind an OAuth access token, or null for any token that does not pass. */
export async function verifyOAuthAccessToken(token: string, now = new Date()): Promise<TokenPrincipal | null> {
  if (token.length > MAX_TOKEN_LENGTH || !JWS_SHAPE.test(token)) return null;
  let payload;
  try {
    payload = await verifyJwsAccessToken(token, {
      jwksFetch: signingKeys,
      jwksCacheKey: JWKS_CACHE_KEY,
      verifyOptions: {
        issuer: oauthIssuer(),
        audience: mcpResource(),
        typ: "at+jwt",
        requiredClaims: ["azp", "sub", "iat", "exp"],
        currentDate: now,
      },
    });
  } catch {
    return null;
  }
  if (payload.cnf !== undefined) return null;
  const { sub, azp, iat, exp } = payload as { sub?: unknown; azp?: unknown; iat?: unknown; exp?: unknown };
  if (typeof sub !== "string" || typeof azp !== "string" || typeof iat !== "number" || typeof exp !== "number") return null;
  return grantPrincipal(sub, azp, iat, new Date(exp * 1000), now);
}
