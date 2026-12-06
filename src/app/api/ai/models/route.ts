import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { aiProviders, aiSetting } from "@/db/schema";
import { openKey } from "@/lib/ai/crypto";
import { describeProviderError, listModels } from "@/lib/ai/providers";
import { validBaseUrl } from "@/lib/ai/settings";
import { sameOrigin } from "@/lib/ai/url";
import { HttpError, KiB, handle, rateLimit, readJson, requireUser } from "@/lib/session";

/*
 * POST /api/ai/models { provider, baseUrl, apiKey?, zdr? } → { models: [{ id, name }] }
 * Lists the provider's models, which doubles as "Test connection". Without apiKey the stored key is
 * used, but only for the origin it was saved with: a stored key is never sent to another host.
 */

const Body = z
  .object({
    provider: z.enum(aiProviders),
    baseUrl: z.string().max(300),
    apiKey: z.string().trim().min(8).max(500).optional(),
    zdr: z.boolean().optional(),
  })
  .strict();

export async function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser();
    rateLimit(`ai-models:${user.id}`, 20, 60_000);
    const body = Body.parse(await readJson(req, 4 * KiB));
    const baseUrl = validBaseUrl(body.baseUrl);
    let apiKey = body.apiKey ?? null;
    if (!apiKey) {
      const [row] = await db.select().from(aiSetting).where(eq(aiSetting.userId, user.id));
      if (row?.keyCipher && sameOrigin(row.baseUrl, baseUrl)) apiKey = openKey(user.id, row.keyCipher);
    }
    if (!apiKey) throw new HttpError(400, "Enter your API key first.", { error: "no_key" });
    try {
      const models = await listModels({ provider: body.provider, baseUrl, apiKey, zdr: !!body.zdr });
      return Response.json({ models }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      const e = describeProviderError(err, apiKey);
      throw new HttpError(e.status === 499 ? 504 : e.status, e.message, { error: e.code });
    }
  });
}
