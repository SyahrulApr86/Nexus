import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { aiUsage } from "@/db/schema";
import { HttpError } from "@/lib/session";

/*
 * Daily caps, per user and UTC day, enforced on the server. A request is reserved before the
 * provider is called (an over-cap request never reaches it); tokens are added after each provider
 * response, so the token cap stops the next request once it is spent.
 */

const today = () => new Date().toISOString().slice(0, 10);

export async function reserveRequest(userId: string, caps: { dailyRequests: number; dailyTokens: number }) {
  const day = today();
  // One statement: insert or increment, but only while under both caps.
  const rows = await db.execute(sql`
    insert into ai_usage (user_id, day, requests, tokens) values (${userId}, ${day}, 1, 0)
    on conflict (user_id, day) do update set requests = ai_usage.requests + 1
    where ai_usage.requests < ${caps.dailyRequests} and ai_usage.tokens < ${caps.dailyTokens}
    returning requests`);
  if (rows.length === 0)
    throw new HttpError(429, "You reached today’s assistant limit. Raise it in Settings → AI, or try again tomorrow.", { error: "daily_cap" });
}

export async function addTokens(userId: string, tokens: number) {
  if (!(tokens > 0)) return;
  const n = Math.min(Math.round(tokens), 100_000_000);
  await db
    .update(aiUsage)
    .set({ tokens: sql`least(${aiUsage.tokens} + ${n}, 2000000000)` })
    .where(and(eq(aiUsage.userId, userId), eq(aiUsage.day, today())));
}

export async function usageToday(userId: string) {
  const [row] = await db.select().from(aiUsage).where(and(eq(aiUsage.userId, userId), eq(aiUsage.day, today())));
  return { requests: row?.requests ?? 0, tokens: row?.tokens ?? 0 };
}
