import { listGrants } from "@/lib/oauth/grants";
import { handle, requireUser } from "@/lib/session";

/** GET /api/oauth/grants → the apps connected to the user's vaults (Settings, Connected apps). */
export async function GET() {
  return handle(async () => {
    const user = await requireUser();
    return listGrants(user.id);
  });
}
