import { ChatInput, chatTurn } from "@/lib/ai/chat";
import { KiB, handle, readJson, requireVault } from "@/lib/session";

/**
 * POST /api/ai/chat { conversationId?, message, contextNoteId? } → text/event-stream (see
 * src/lib/ai/chat.ts). Errors before the reply starts (no key, daily cap, rate limit) are JSON.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const { user, vaultId } = await requireVault();
    const body = ChatInput.parse(await readJson(req, 64 * KiB));
    return chatTurn({ userId: user.id, vaultId }, body, req.signal);
  });
}
