import { z } from "zod";
import { importAttachmentFromUrl } from "@/lib/attachments";
import { NotePath } from "@/lib/notes";
import { KiB, handle, rateLimit, readJson, requireVault } from "@/lib/session";

/**
 * POST { url, folder? }: download an image from a web link into the vault, as if it had been
 * uploaded (paste of a web page, "Download as attachment" on a pasted image link).
 *
 * The server fetches it, so it guards against being pointed at internal services (SSRF): http(s)
 * on ports 80/443 only, every resolved address checked (no loopback, private, link-local, CGNAT,
 * metadata or reserved ranges, IPv4-mapped forms included) on the socket's own lookup, at most 3
 * redirects each checked again, 15 s for the whole download, 25 MiB streamed cap. Only images
 * are kept (sniffed from the bytes). Counted with uploads (120 per user per minute) and limited to
 * 30 imports per user per minute on top.
 * Returns 201 { id, path, mime, size }.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const { user, vaultId } = await requireVault();
    rateLimit(`attach-url:${user.id}`, 30, 60_000);
    rateLimit(`attach:${user.id}`, 120, 60_000);
    const body = z
      .object({ url: z.string().min(1).max(2048), folder: NotePath.optional() })
      .parse(await readJson(req, 8 * KiB));
    const info = await importAttachmentFromUrl(vaultId, { url: body.url, folder: body.folder });
    return Response.json(info, { status: 201 });
  });
}
