import { MAX_QUERY_LENGTH, parseSearchOptions, search } from "@/lib/search";
import { handle, requireVault } from "@/lib/session";

/**
 * GET /api/search?q=…&sort=relevance|modified|created|name&offset=0&limit=50
 * → { hits, hasMore, suggestion, fuzzy, terms }. Syntax: see src/lib/search/parse.ts.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const { vaultId } = await requireVault();
    const params = new URL(req.url).searchParams;
    const q = (params.get("q") ?? "").slice(0, MAX_QUERY_LENGTH);
    const opts = parseSearchOptions({ sort: params.get("sort"), offset: params.get("offset"), limit: params.get("limit") });
    return search(vaultId, q, opts);
  });
}
