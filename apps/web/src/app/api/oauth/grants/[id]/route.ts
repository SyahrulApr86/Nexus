import { revokeGrant } from "@/lib/oauth/grants";
import { handle, requireUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/oauth/grants/:id → disconnects the app at once (its tokens stop working). 404 otherwise. */
export async function DELETE(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const user = await requireUser();
    return revokeGrant(user.id, (await params).id);
  });
}
