import { deleteKey } from "@/lib/ai/settings";
import { handle, requireUser } from "@/lib/session";

/** DELETE /api/ai/settings/key → removes the stored API key; the other settings stay. */
export async function DELETE() {
  return handle(async () => {
    const user = await requireUser();
    await deleteKey(user.id);
    return { ok: true };
  });
}
