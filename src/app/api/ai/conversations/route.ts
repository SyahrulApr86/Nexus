import { listConversations } from "@/lib/ai/conversations";
import { handle, requireVault } from "@/lib/session";

/** GET /api/ai/conversations → the user's chats about the active vault, newest first. */
export async function GET() {
  return handle(async () => {
    const { user, vaultId } = await requireVault();
    return Response.json(await listConversations(user.id, vaultId), { headers: { "Cache-Control": "no-store" } });
  });
}
