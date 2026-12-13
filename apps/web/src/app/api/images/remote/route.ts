import { z } from "zod";
import { ATTACHMENT_CSP } from "@/lib/attachments/headers";
import { remoteImage } from "@/lib/attachments/remote-images";
import { handle, rateLimit, requireUser } from "@/lib/session";

/**
 * GET ?url=<http(s) image>: a picture from another site, for `![](https://…)` in a note. The server
 * downloads it (guarded against SSRF, 10 MiB at most, image bytes only: src/lib/attachments/remote-images.ts),
 * so the reader's browser never contacts that site. Signed-in users only, 300 per user per minute.
 * Served like an attachment: sniffed type, nosniff, sandbox policy, SVG never inline at its own URL.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser();
    rateLimit(`remote-image:${user.id}`, 300, 60_000);
    const url = z.string().min(1).max(2048).parse(new URL(req.url).searchParams.get("url"));
    const image = await remoteImage(user.id, url);
    return new Response(image.bytes, {
      headers: {
        "Content-Type": image.mime,
        "Content-Length": String(image.bytes.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": ATTACHMENT_CSP,
        "Content-Disposition": image.inline ? "inline" : "attachment",
        "Cache-Control": "private, max-age=604800",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  });
}
