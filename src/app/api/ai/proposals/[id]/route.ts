import { z } from "zod";
import { applyProposal, discardProposal } from "@/lib/ai/proposals";
import { HttpError, KiB, handle, rateLimit, readJson, requireVault } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({ action: z.enum(["apply", "discard"]) }).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/ai/proposals/:id { action: "apply" | "discard" } → { proposal, note? }
 * Apply writes exactly the reviewed change, only if the note is unchanged since (409 otherwise).
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { user, vaultId } = await requireVault();
    const { id } = await ctx.params;
    if (!UUID.test(id)) throw new HttpError(404, "Proposal not found");
    rateLimit(`ai-proposal:${user.id}`, 60, 60_000);
    const { action } = Body.parse(await readJson(req, KiB));
    if (action === "apply") return applyProposal(user.id, vaultId, id);
    return { proposal: await discardProposal(user.id, vaultId, id), note: null };
  });
}
