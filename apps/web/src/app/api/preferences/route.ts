import { PatchPreferencesBody } from "@nexus/core/preferences";
import { getPreferences, patchPreferences } from "@/lib/preferences";
import { KiB, handle, rateLimit, readJson, requireUser } from "@/lib/session";

/*
 * Preferences that follow the signed-in user across devices and apps (daily notes, templates and
 * properties, attachments and link format). Not vault-scoped.
 */

const noStore = { "Cache-Control": "no-store" };

/** GET /api/preferences → { preferences, updatedAt | null } */
export async function GET() {
  return handle(async () => {
    const user = await requireUser();
    return Response.json(await getPreferences(user.id), { headers: noStore });
  });
}

/** PATCH /api/preferences { daily?, templates?, attachments? } → { preferences, updatedAt } */
export async function PATCH(req: Request) {
  return handle(async () => {
    const user = await requireUser();
    rateLimit(`preferences:${user.id}`, 120, 60_000);
    const body = PatchPreferencesBody.parse(await readJson(req, 64 * KiB));
    return Response.json(await patchPreferences(user.id, body), { headers: noStore });
  });
}
