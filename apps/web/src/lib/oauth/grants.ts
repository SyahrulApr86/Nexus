import "server-only";
import { and, count, desc, eq, gt, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  oauthVaultGrant,
  vault,
  type ApiTokenScope,
} from "@/db/schema";
import type { TokenPrincipal } from "@/lib/api-tokens";
import { HttpError } from "@/lib/session";
import { OAUTH_LIMITS } from "./config";

/*
 * Grants: which vault, at which access level, a user gave an OAuth client (an MCP client such as
 * Claude). Better Auth issues and rotates the tokens; this file decides what a valid token may do.
 * Security model (named risk areas):
 * - Access control: a grant binds ONE client to ONE vault of its user with a scope, `read` or
 *   `write`, as an API token does. /api/mcp looks the grant up on every request, so revoking it
 *   (or deleting the vault, the client or the user, by cascade) ends access at once, even for an
 *   access token that has not expired yet.
 * - Authentication: an access token issued before the grant's latest consent (`iat` before
 *   `grantedAt`) is refused, so a token from an earlier grant never acts on a newly chosen vault.
 * - Resource limits: anonymous registrations are capped per hour, and clients nobody consented to
 *   are deleted after OAUTH_LIMITS.unusedClientDays.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Records (or replaces) what `userId` chose for `clientId`, answered to `redirectUri`. The caller
 * has checked the vault is theirs.
 */
export async function saveGrant(
  userId: string,
  clientId: string,
  vaultId: string,
  scope: ApiTokenScope,
  redirectUri: string | null,
) {
  const now = new Date();
  const host = redirectHost(redirectUri);
  await db
    .insert(oauthVaultGrant)
    .values({ userId, clientId, vaultId, scope, redirectHost: host, grantedAt: now })
    .onConflictDoUpdate({
      target: [oauthVaultGrant.userId, oauthVaultGrant.clientId],
      set: { vaultId, scope, redirectHost: host, grantedAt: now },
    });
}

/** The apps connected to the user's vaults, newest first: what Settings lists under Connected apps. */
export async function listGrants(userId: string) {
  const rows = await db
    .select({
      id: oauthVaultGrant.id,
      clientName: oauthClient.name,
      redirectHost: oauthVaultGrant.redirectHost,
      vaultId: oauthVaultGrant.vaultId,
      vaultName: vault.name,
      scope: oauthVaultGrant.scope,
      createdAt: oauthVaultGrant.createdAt,
      grantedAt: oauthVaultGrant.grantedAt,
      lastUsedAt: oauthVaultGrant.lastUsedAt,
    })
    .from(oauthVaultGrant)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthVaultGrant.clientId))
    .innerJoin(vault, eq(vault.id, oauthVaultGrant.vaultId))
    .where(eq(oauthVaultGrant.userId, userId))
    .orderBy(desc(oauthVaultGrant.grantedAt));
  // The registrant chose the name; the redirect host is what identifies where the code went.
  return rows;
}

/** The host of a redirect URI, for display; null when it does not parse. */
export function redirectHost(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    return new URL(uri).host || null;
  } catch {
    return null;
  }
}

/**
 * Disconnects grant `id` of `userId`: deletes the grant, revokes the client's refresh tokens for
 * this user, deletes its opaque access tokens and the stored consent, so the next connection asks
 * again. Idempotent per id; 404 for another user's grant or a missing one.
 */
export async function revokeGrant(userId: string, id: string) {
  if (!UUID.test(id)) throw new HttpError(404, "Connection not found");
  return db.transaction(async (tx) => {
    const [g] = await tx
      .delete(oauthVaultGrant)
      .where(and(eq(oauthVaultGrant.id, id), eq(oauthVaultGrant.userId, userId)))
      .returning({ clientId: oauthVaultGrant.clientId });
    if (!g) throw new HttpError(404, "Connection not found");
    const mine = (t: typeof oauthRefreshToken | typeof oauthAccessToken | typeof oauthConsent) =>
      and(eq(t.userId, userId), eq(t.clientId, g.clientId));
    await tx
      .update(oauthRefreshToken)
      .set({ revoked: new Date() })
      .where(and(mine(oauthRefreshToken), isNull(oauthRefreshToken.revoked)));
    await tx.delete(oauthAccessToken).where(mine(oauthAccessToken));
    await tx.delete(oauthConsent).where(mine(oauthConsent));
    return { ok: true as const, id };
  });
}

/**
 * The principal behind a verified OAuth access token for `userId` (its `sub`) from `clientId`
 * (its `azp`), or null when there is no grant, the client is disabled, the vault is no longer the
 * user's, or the token predates the grant. Records lastUsedAt at most once a minute.
 */
export async function grantPrincipal(
  userId: string,
  clientId: string,
  issuedAt: number,
  expiresAt: Date,
  now = new Date(),
): Promise<TokenPrincipal | null> {
  const [row] = await db
    .select({
      id: oauthVaultGrant.id,
      vaultId: oauthVaultGrant.vaultId,
      scope: oauthVaultGrant.scope,
      grantedAt: oauthVaultGrant.grantedAt,
      lastUsedAt: oauthVaultGrant.lastUsedAt,
      owner: vault.ownerId,
      disabled: oauthClient.disabled,
    })
    .from(oauthVaultGrant)
    .innerJoin(vault, eq(vault.id, oauthVaultGrant.vaultId))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthVaultGrant.clientId))
    .where(and(eq(oauthVaultGrant.userId, userId), eq(oauthVaultGrant.clientId, clientId)))
    .limit(1);
  if (!row || row.disabled) return null;
  // Defence in depth: the vault must still belong to the token's user.
  if (row.owner !== userId) return null;
  // `iat` has whole seconds; a token from the same second as the consent still counts.
  if (issuedAt < Math.floor(row.grantedAt.getTime() / 1000)) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= OAUTH_LIMITS.lastUsedEveryMs) {
    const stale = new Date(now.getTime() - OAUTH_LIMITS.lastUsedEveryMs);
    await db
      .update(oauthVaultGrant)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(oauthVaultGrant.id, row.id),
          or(isNull(oauthVaultGrant.lastUsedAt), lt(oauthVaultGrant.lastUsedAt, stale)),
        ),
      );
  }
  return { tokenId: row.id, userId, vaultId: row.vaultId, scope: row.scope, expiresAt };
}

/**
 * Housekeeping before an anonymous registration: deletes clients without an owner that nobody has
 * consented to for OAUTH_LIMITS.unusedClientDays, then refuses (429) once
 * OAUTH_LIMITS.registrationsPerHour clients were registered in the last hour.
 */
export async function admitRegistration(now = new Date()) {
  const stale = new Date(now.getTime() - OAUTH_LIMITS.unusedClientDays * 86_400_000);
  await db
    .delete(oauthClient)
    .where(
      and(
        isNull(oauthClient.userId),
        lt(oauthClient.createdAt, stale),
        notExists(db.select({ x: sql`1` }).from(oauthConsent).where(eq(oauthConsent.clientId, oauthClient.clientId))),
        notExists(
          db.select({ x: sql`1` }).from(oauthVaultGrant).where(eq(oauthVaultGrant.clientId, oauthClient.clientId)),
        ),
        notExists(
          db
            .select({ x: sql`1` })
            .from(oauthRefreshToken)
            .where(eq(oauthRefreshToken.clientId, oauthClient.clientId)),
        ),
      ),
    );
  const hourAgo = new Date(now.getTime() - 60 * 60_000);
  const [{ recent }] = await db
    .select({ recent: count() })
    .from(oauthClient)
    .where(and(isNull(oauthClient.userId), gt(oauthClient.createdAt, hourAgo)));
  if (recent >= OAUTH_LIMITS.registrationsPerHour) throw new HttpError(429, "Too many client registrations, try again later");
}

