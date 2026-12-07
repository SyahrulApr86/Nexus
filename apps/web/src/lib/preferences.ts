import "server-only";
import { eq, sql } from "drizzle-orm";
import { mergePreferences, parsePreferences, type PatchPreferencesBody, type PreferencesResponse } from "@nexus/core/preferences";
import { db } from "@/db";
import { userPreference } from "@/db/schema";

/* Synced per-user preferences (GET/PATCH /api/preferences). Shape and cleaning: @nexus/core/preferences. */

export async function getPreferences(userId: string): Promise<PreferencesResponse> {
  const [row] = await db
    .select({ data: userPreference.data, updatedAt: userPreference.updatedAt })
    .from(userPreference)
    .where(eq(userPreference.userId, userId));
  return { preferences: parsePreferences(row?.data), updatedAt: row ? row.updatedAt.toISOString() : null };
}

/**
 * Merges the patch into the stored document. The row is locked for the read-merge-write, so two
 * devices saving different sections at once both keep their change.
 */
export async function patchPreferences(userId: string, patch: PatchPreferencesBody): Promise<PreferencesResponse> {
  return db.transaction(async (tx) => {
    await tx.insert(userPreference).values({ userId, data: {} }).onConflictDoNothing();
    const [row] = await tx
      .select({ data: userPreference.data })
      .from(userPreference)
      .where(eq(userPreference.userId, userId))
      .for("update");
    const data = mergePreferences(row?.data, patch);
    const [saved] = await tx
      .update(userPreference)
      .set({ data, updatedAt: sql`now()` })
      .where(eq(userPreference.userId, userId))
      .returning({ updatedAt: userPreference.updatedAt });
    return { preferences: data, updatedAt: saved.updatedAt.toISOString() };
  });
}
