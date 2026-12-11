import { getAuth } from "@/lib/auth";
import { OAUTH_LIMITS } from "@/lib/oauth/config";
import { HttpError, readBody } from "@/lib/session";
import { toNextJsHandler } from "better-auth/next-js";

export const GET = (req: Request) => toNextJsHandler(getAuth()).GET(req);

/**
 * The OAuth endpoints (/api/auth/oauth2/*) take requests from anyone, registration included, so
 * their bodies are read here with a size limit before Better Auth parses them (Next sets none).
 */
export async function POST(req: Request) {
  if (new URL(req.url).pathname.startsWith("/api/auth/oauth2/")) {
    let body: Uint8Array;
    try {
      body = await readBody(req, OAUTH_LIMITS.bodyBytes);
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ error: "invalid_request", error_description: e.message }, { status: e.status });
      throw e;
    }
    // Rebuilt from its parts: Next's request object cannot be passed to the Request constructor.
    req = new Request(req.url, { method: req.method, headers: req.headers, body: body as BodyInit });
  }
  return toNextJsHandler(getAuth()).POST(req);
}
