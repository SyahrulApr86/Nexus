import "server-only";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import { apiTokenScopes, type ApiTokenScope } from "@/db/schema";
import { getAuth } from "@/lib/auth";
import { HttpError, resolveVaultId } from "@/lib/session";
import { saveGrant } from "./grants";

/*
 * The consent step of the OAuth flow. Better Auth sends the browser to /oauth/consent with the
 * authorization request as a signed query (HMAC with BETTER_AUTH_SECRET, expiring after the code
 * lifetime), so nothing the page or the client shows or posts back can be altered: the client, its
 * redirect URI and the requested resource are read from the verified query only. The user picks a
 * vault and an access level; the answer goes to Better Auth, which redirects to the client with a
 * code (or `access_denied`), and the grant is recorded for /api/mcp (src/lib/oauth/grants.ts).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/oauth/consent body. `vaultId` and `scope` are required to accept. */
export const ConsentBody = z
  .object({
    oauthQuery: z.string().min(1).max(8 * 1024),
    accept: z.boolean(),
    vaultId: z.string().regex(UUID, "Invalid vault").optional(),
    scope: z.enum(apiTokenScopes).optional(),
  })
  .strict();
export type ConsentInput = z.infer<typeof ConsentBody>;

/** The signed authorization request in a page's query, verified; null when changed or expired. */
export async function verifiedAuthorizationQuery(search: string | URLSearchParams): Promise<URLSearchParams | null> {
  const params = new URLSearchParams(search);
  // Only the signed parameters: the page's own (none today) would break the signature.
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams([...params].filter(([key]) => signed.has(key))).toString();
  if (!query) return null;
  const { secret } = await getAuth().$context;
  return (await verifyOAuthQueryParams(query, secret)) ? new URLSearchParams(query) : null;
}

export const EXPIRED = "This request has expired. Go back to the app and connect again.";

/** The client sends the user back here: an absolute http(s) URL, or a path on this site. */
function safeNext(url: unknown): string {
  if (typeof url !== "string") throw new HttpError(502, "The sign-in service gave no next step");
  let parsed: URL;
  try {
    parsed = new URL(url, "http://relative.invalid");
  } catch {
    throw new HttpError(502, "The sign-in service gave no next step");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new HttpError(502, "The sign-in service gave no next step");
  return url;
}

/**
 * Accepts or denies the authorization request in `input.oauthQuery` for the signed-in `userId`.
 * `headers`: the request's own (its session cookie authenticates the consent at Better Auth).
 * Returns where the browser goes next: the client's redirect URI with a code or an error.
 */
export async function answerConsent(userId: string, headers: Headers, input: ConsentInput): Promise<{ url: string }> {
  const query = await verifiedAuthorizationQuery(input.oauthQuery);
  const clientId = query?.get("client_id");
  if (!query || !clientId) throw new HttpError(400, EXPIRED);

  let grant: { vaultId: string; scope: ApiTokenScope } | null = null;
  if (input.accept) {
    if (!input.vaultId || !input.scope) throw new HttpError(400, "Choose a vault and what the app may do");
    // 404 for a vault that is not the user's.
    grant = { vaultId: await resolveVaultId(userId, input.vaultId), scope: input.scope };
  }

  let result: { url?: unknown };
  try {
    // A copy: Better Auth sets Accept on the headers it is given, and the request's are read-only.
    result = await getAuth().api.oauth2Consent({
      headers: new Headers(headers),
      body: { accept: input.accept, oauth_query: query.toString() },
    });
  } catch (e) {
    if (isAPIError(e)) throw new HttpError(400, EXPIRED);
    throw e;
  }
  // After Better Auth issued the code and before the browser can deliver it: by the time the
  // client trades the code for tokens, the grant they act under exists.
  if (grant) await saveGrant(userId, clientId, grant.vaultId, grant.scope, query.get("redirect_uri"));
  return { url: safeNext(result.url) };
}
