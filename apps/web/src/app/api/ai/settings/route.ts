import { SettingsInput, deleteSettings, getSettings, saveSettings } from "@/lib/ai/settings";
import { usageToday } from "@/lib/ai/usage";
import { KiB, handle, rateLimit, readJson, requireUser } from "@/lib/session";

/*
 * The signed-in user's assistant settings (bring your own key). The API key is write-only: GET
 * returns whether one is set and its last four characters, never the key.
 */

const noStore = { "Cache-Control": "no-store" };

/** GET /api/ai/settings → { settings | null, usage: { requests, tokens } } */
export async function GET() {
  return handle(async () => {
    const user = await requireUser();
    const [settings, usage] = await Promise.all([getSettings(user.id), usageToday(user.id)]);
    return Response.json({ settings, usage }, { headers: noStore });
  });
}

/** PUT /api/ai/settings { provider, baseUrl, model, apiKey?, zdr, dailyRequests, dailyTokens } */
export async function PUT(req: Request) {
  return handle(async () => {
    const user = await requireUser();
    rateLimit(`ai-settings:${user.id}`, 30, 60_000);
    const body = SettingsInput.parse(await readJson(req, 4 * KiB));
    return Response.json({ settings: await saveSettings(user.id, body) }, { headers: noStore });
  });
}

/** DELETE /api/ai/settings → forgets the settings and the key. */
export async function DELETE() {
  return handle(async () => {
    const user = await requireUser();
    await deleteSettings(user.id);
    return { ok: true };
  });
}
