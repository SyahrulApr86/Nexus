import "server-only";
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { getAuth } from "@/lib/auth";
import { protectedResourceMetadata } from "./config";

/*
 * The discovery documents MCP clients read before they register and sign in. Public, so any origin
 * may read them (CORS without credentials): a client running in a browser needs that. They are
 * built per request from BETTER_AUTH_URL, never prerendered: each handler reads its request, which
 * makes Next render it at request time (Cache Components).
 *
 * Where clients look differs, so each document is served at every place a client may try:
 * - protected resource metadata (RFC 9728): /.well-known/oauth-protected-resource and its
 *   resource-path form /.well-known/oauth-protected-resource/api/mcp;
 * - authorization server metadata (RFC 8414) for the issuer <origin>/api/auth: the path-inserted
 *   /.well-known/oauth-authorization-server/api/auth, and the bare root that older clients use;
 * - OpenID configuration: /.well-known/openid-configuration/api/auth and the root (Better Auth
 *   serves /api/auth/.well-known/openid-configuration itself).
 */

const PUBLIC = { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" };

export async function servePreflight() {
  return new Response(null, {
    status: 204,
    headers: { ...PUBLIC, "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "mcp-protocol-version" },
  });
}

/** Reading the request keeps a GET handler out of the build-time prerender. */
function atRequestTime(req: Request) {
  return req.headers.get("accept");
}

export async function serveProtectedResourceMetadata(req: Request) {
  atRequestTime(req);
  return Response.json(protectedResourceMetadata(), { headers: PUBLIC });
}

/**
 * Better Auth's document without DPoP: /api/mcp takes bearer tokens only, and the token endpoint
 * refuses DPoP proofs (src/lib/auth.ts), so no client is invited to bind its tokens.
 */
async function withoutDpop(res: Response): Promise<Response> {
  if (!res.ok) return res;
  const doc = (await res.json()) as Record<string, unknown>;
  delete doc.dpop_signing_alg_values_supported;
  return Response.json(doc, { status: res.status, headers: res.headers });
}

export async function serveAuthServerMetadata(req: Request) {
  atRequestTime(req);
  return withoutDpop(await oauthProviderAuthServerMetadata(getAuth(), { headers: PUBLIC })(req));
}

export async function serveOpenIdConfiguration(req: Request) {
  atRequestTime(req);
  return withoutDpop(await oauthProviderOpenIdConfigMetadata(getAuth(), { headers: PUBLIC })(req));
}
