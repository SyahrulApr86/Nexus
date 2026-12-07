import { NotesBatchBody } from "@nexus/core/api-types";
import { getNotesBatch } from "@/lib/notes";
import { handle, readJson, requireVault } from "@/lib/session";

/** 100 ids as JSON is a few kilobytes. */
const BODY_LIMIT = 16 * 1024;

/**
 * POST /api/notes/batch { ids }: up to 100 notes of the active vault with their content, for a
 * device that keeps its own copy of the vault (the mobile app's offline store) and syncs what
 * changed. Unknown ids are left out of the answer.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const { vaultId } = await requireVault();
    const { ids } = NotesBatchBody.parse(await readJson(req, BODY_LIMIT));
    return { notes: await getNotesBatch(vaultId, [...new Set(ids)]) };
  });
}
