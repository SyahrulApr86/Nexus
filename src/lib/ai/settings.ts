import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { aiProviders, aiSetting, type AiProvider } from "@/db/schema";
import { HttpError } from "@/lib/session";
import { last4, openKey, sealKey } from "./crypto";
import { urlRules } from "./policy";
import { checkBaseUrl, isCommandCode, sameOrigin } from "./url";

/*
 * A user's assistant settings (bring your own key). The API key is accepted on save, sealed
 * (crypto.ts) and never sent back: the browser only ever sees whether a key is set and its last
 * four characters.
 */

export type PublicSettings = {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyLast4: string | null;
  /** A key is stored but can no longer be opened (the server secret changed): enter it again. */
  keyUnreadable: boolean;
  zdr: boolean;
  dailyRequests: number;
  dailyTokens: number;
};

/** What a provider call needs; server-side only. */
export type ProviderConfig = {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  zdr: boolean;
};

export const SettingsInput = z
  .object({
    provider: z.enum(aiProviders),
    baseUrl: z.string().max(300),
    model: z.string().trim().max(200),
    /** A new key; omitted keeps the stored one (when the base URL's origin is unchanged). */
    apiKey: z.string().trim().min(8).max(500).optional(),
    zdr: z.boolean(),
    dailyRequests: z.number().int().min(1).max(10_000),
    dailyTokens: z.number().int().min(1_000).max(100_000_000),
  })
  .strict();

export function validBaseUrl(raw: string): string {
  const r = checkBaseUrl(raw, urlRules());
  if (!r.ok) throw new HttpError(400, r.error);
  return r.url;
}

export async function getSettings(userId: string): Promise<PublicSettings | null> {
  const [row] = await db.select().from(aiSetting).where(eq(aiSetting.userId, userId));
  if (!row) return null;
  const readable = row.keyCipher ? openKey(userId, row.keyCipher) !== null : false;
  return {
    provider: row.provider,
    baseUrl: row.baseUrl,
    model: row.model,
    hasKey: readable,
    keyLast4: readable ? row.keyLast4 : null,
    keyUnreadable: !!row.keyCipher && !readable,
    zdr: row.zdr,
    dailyRequests: row.dailyRequests,
    dailyTokens: row.dailyTokens,
  };
}

export async function saveSettings(userId: string, input: z.infer<typeof SettingsInput>): Promise<PublicSettings> {
  const baseUrl = validBaseUrl(input.baseUrl);
  const [prev] = await db.select().from(aiSetting).where(eq(aiSetting.userId, userId));
  let keyCipher: string | null = prev?.keyCipher ?? null;
  let keyLast4: string | null = prev?.keyLast4 ?? null;
  if (input.apiKey) {
    keyCipher = sealKey(userId, input.apiKey);
    keyLast4 = last4(input.apiKey);
  } else if (prev && !sameOrigin(prev.baseUrl, baseUrl)) {
    // A stored key is never sent to a different host than the one it was entered for.
    keyCipher = null;
    keyLast4 = null;
  }
  const values = {
    provider: input.provider,
    baseUrl,
    model: input.model,
    keyCipher,
    keyLast4,
    zdr: input.zdr,
    dailyRequests: input.dailyRequests,
    dailyTokens: input.dailyTokens,
  };
  await db
    .insert(aiSetting)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: aiSetting.userId, set: { ...values, updatedAt: new Date() } });
  return (await getSettings(userId))!;
}

export async function deleteKey(userId: string) {
  await db.update(aiSetting).set({ keyCipher: null, keyLast4: null, updatedAt: new Date() }).where(eq(aiSetting.userId, userId));
}

export async function deleteSettings(userId: string) {
  await db.delete(aiSetting).where(eq(aiSetting.userId, userId));
}

/** The config for a provider call, or an HttpError the panel can show. */
export async function providerConfig(userId: string): Promise<ProviderConfig & { dailyRequests: number; dailyTokens: number }> {
  const [row] = await db.select().from(aiSetting).where(eq(aiSetting.userId, userId));
  if (!row || !row.keyCipher) throw new HttpError(412, "Add your API key in Settings → AI first.", { error: "no_key" });
  const apiKey = openKey(userId, row.keyCipher);
  if (!apiKey) throw new HttpError(412, "Your saved API key can’t be read any more. Enter it again in Settings → AI.", { error: "no_key" });
  if (!row.model) throw new HttpError(412, "Choose a model in Settings → AI first.", { error: "no_model" });
  return {
    provider: row.provider,
    baseUrl: validBaseUrl(row.baseUrl),
    model: row.model,
    apiKey,
    zdr: row.zdr,
    dailyRequests: row.dailyRequests,
    dailyTokens: row.dailyTokens,
  };
}

/** The default zero-retention choice for a base URL (on for Command Code). */
export const defaultZdr = (baseUrl: string) => isCommandCode(baseUrl);
