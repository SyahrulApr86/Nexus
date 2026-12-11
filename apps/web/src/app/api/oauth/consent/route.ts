import { headers } from "next/headers";
import { OAUTH_LIMITS } from "@/lib/oauth/config";
import { ConsentBody, answerConsent } from "@/lib/oauth/consent";
import { KiB, handle, rateLimit, readJson, requireUser } from "@/lib/session";

/**
 * POST /api/oauth/consent { oauthQuery, accept, vaultId?, scope? } → { url }: the signed-in user's
 * answer to an app asking for their vault (the consent page, src/app/oauth/consent). The usual
 * cookie-route guards: same-origin check (no cross-site form can answer for the user), JSON only,
 * a size limit. The browser then goes to `url`: the app's redirect URI with a code or an error.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser();
    rateLimit(`oauth-consent:${user.id}`, OAUTH_LIMITS.consentsPerHour, 60 * 60_000);
    const body = ConsentBody.parse(await readJson(req, 16 * KiB));
    const next = await answerConsent(user.id, await headers(), body);
    return Response.json(next, { headers: { "Cache-Control": "no-store" } });
  });
}
