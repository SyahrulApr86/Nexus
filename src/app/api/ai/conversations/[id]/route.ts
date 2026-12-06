import { conversationMessages, deleteConversation, ownedConversation } from "@/lib/ai/conversations";
import { handle, requireVault } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function idOf(ctx: Ctx) {
  const { id } = await ctx.params;
  return UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000";
}

/** GET /api/ai/conversations/:id → { id, title, messages } (404 unless the user's, in the active vault). */
export async function GET(_req: Request, ctx: Ctx) {
  return handle(async () => {
    const { user, vaultId } = await requireVault();
    const c = await ownedConversation(user.id, vaultId, await idOf(ctx));
    return Response.json(
      { id: c.id, title: c.title, messages: await conversationMessages(c.id) },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
}

/** DELETE /api/ai/conversations/:id → deletes the chat, its messages and its proposals. */
export async function DELETE(_req: Request, ctx: Ctx) {
  return handle(async () => {
    const { user, vaultId } = await requireVault();
    await deleteConversation(user.id, vaultId, await idOf(ctx));
    return { ok: true };
  });
}
