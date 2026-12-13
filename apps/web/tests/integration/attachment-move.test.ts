import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/db";
import { attachment, noteRevision } from "@/db/schema";
import {
  getAttachment,
  importAttachmentFromUrl,
  listAttachments,
  renameAttachment,
  renameFolderWithAttachments,
  uploadAttachment,
} from "@/lib/attachments";
import { isBlockedAddress } from "@/lib/attachments/remote";
import { createNote, listTree } from "@/lib/notes";
import { describeDb, expectHttpError, linksOf, noteRow, useVaults } from "./fixtures";

const current = { vaultId: "", userId: "" };
vi.mock("@/lib/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/session")>();
  return {
    ...real,
    requireVault: async () => ({ user: { id: current.userId }, vaultId: current.vaultId }),
    requireUser: async () => ({ id: current.userId }),
  };
});
const attachmentsRoute = await import("@/app/api/attachments/route");
const importRoute = await import("@/app/api/attachments/import-url/route");
const remoteImageRoute = await import("@/app/api/images/remote/route");
const foldersRoute = await import("@/app/api/folders/route");

const png = (seed: number, size = 256) => {
  const b = new Uint8Array(size).fill(seed);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};
const json = (method: string, url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describeDb("attachment rename and move", () => {
  const v = useVaults();
  let dir = "";

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "nexus-attach-move-"));
    process.env.NEXUS_DATA_DIR = dir;
  });
  beforeEach(async () => {
    await db.delete(attachment).where(inArray(attachment.vaultId, [v.a, v.b]));
    Object.assign(current, { vaultId: v.a, userId: v.userId });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("renames a file and updates every form of link to it, keeping a revision", async () => {
    await uploadAttachment(v.a, { name: "photo.png", folder: "Attachments", bytes: png(1) });
    await uploadAttachment(v.a, { name: "other.png", folder: "Attachments", bytes: png(2) });
    const n = await createNote(
      v.a,
      "Trip",
      "![[photo.png]] ![[photo.png|300]] ![[Attachments/photo.png|Cap]]\n![a](Attachments/photo.png) [l](<Attachments/photo.png>)\n`![[photo.png]]` ![[other.png]]",
    );
    const untouched = await createNote(v.a, "Plain", "no images here");
    const res = await renameAttachment(v.a, "Attachments/photo.png", "Attachments/beach day");
    expect(res).toEqual({ path: "Attachments/beach day.png", updatedLinks: 1 });
    expect((await noteRow(v.a, n.id)).content).toBe(
      "![[beach day.png]] ![[beach day.png|300]] ![[Attachments/beach day.png|Cap]]\n![a](Attachments/beach%20day.png) [l](<Attachments/beach day.png>)\n`![[photo.png]]` ![[other.png]]",
    );
    expect((await noteRow(v.a, untouched.id)).content).toBe("no images here");
    expect((await linksOf(n.id)).map((l) => l.target)).toContain("beach day.png");
    const revs = await db.select({ reason: noteRevision.reason }).from(noteRevision).where(eq(noteRevision.noteId, n.id));
    expect(revs.map((r) => r.reason)).toContain("rename");
    expect(await getAttachment(v.a, "Attachments/photo.png")).toBeNull();
    expect(await getAttachment(v.a, "Attachments/beach day.png")).toMatchObject({ mime: "image/png" });
  });

  it("moves into a new folder, creating it, and rewrites canvases", async () => {
    await uploadAttachment(v.a, { name: "photo.png", folder: "Attachments", bytes: png(1) });
    const canvas = await createNote(
      v.a,
      "Board.canvas",
      JSON.stringify({ nodes: [{ id: "f", type: "file", x: 0, y: 0, width: 200, height: 200, file: "Attachments/photo.png" }, { id: "t", type: "text", x: 0, y: 300, width: 200, height: 60, text: "![[photo.png]]" }], edges: [] }),
    );
    await renameAttachment(v.a, "Attachments/photo.png", "Media/2026/photo.png");
    expect((await listTree(v.a)).folders).toEqual(expect.arrayContaining(["Media", "Media/2026"]));
    const doc = JSON.parse((await noteRow(v.a, canvas.id)).content);
    expect(doc.nodes[0].file).toBe("Media/2026/photo.png");
    expect(doc.nodes[1].text).toBe("![[photo.png]]"); // the bare name still resolves to the moved file
  });

  it("keeps the extension and refuses a taken path, a missing file and another extension", async () => {
    await uploadAttachment(v.a, { name: "a.png", bytes: png(1) });
    await uploadAttachment(v.a, { name: "b.png", bytes: png(2) });
    expect((await renameAttachment(v.a, "a.png", "c.PNG")).path).toBe("c.png");
    await expectHttpError(renameAttachment(v.a, "c.png", "b.png"), 409);
    await expectHttpError(renameAttachment(v.a, "c.png", "c.jpg"), 400);
    await expectHttpError(renameAttachment(v.a, "missing.png", "x.png"), 404);
    // Dot segments are cleaned like note paths: the file never leaves the vault.
    expect((await renameAttachment(v.a, "c.png", "../../c")).path).toBe("c.png");
    expect((await renameAttachment(v.a, "c.png", "a/./b/../d")).path).toBe("a/b/d.png");
    expect(await renameAttachment(v.a, "a/b/d.png", "a/b/d")).toEqual({ path: "a/b/d.png", updatedLinks: 0 });
  });

  it("never touches another vault", async () => {
    await uploadAttachment(v.a, { name: "p.png", bytes: png(1) });
    await uploadAttachment(v.b, { name: "p.png", bytes: png(1) });
    const nb = await createNote(v.b, "B", "![[p.png]]");
    await expectHttpError(renameAttachment(v.b, "missing.png", "x.png"), 404);
    await renameAttachment(v.a, "p.png", "q.png");
    expect((await noteRow(v.b, nb.id)).content).toBe("![[p.png]]");
    expect((await listAttachments(v.b, null)).items.map((i) => i.path)).toEqual(["p.png"]);
  });

  it("PATCH /api/attachments renames through the route", async () => {
    await uploadAttachment(v.a, { name: "p.png", bytes: png(1) });
    const r = await attachmentsRoute.PATCH(json("PATCH", "/api/attachments", { path: "p.png", newPath: "Shots/p2" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ path: "Shots/p2.png", updatedLinks: 0 });
    const bad = await attachmentsRoute.PATCH(json("PATCH", "/api/attachments", { path: "p.png" }));
    expect(bad.status).toBe(400);
  });

  it("moving a folder moves its attachments and rewrites links to them", async () => {
    await uploadAttachment(v.a, { name: "x.png", folder: "Proj/img", bytes: png(1) });
    await uploadAttachment(v.a, { name: "y.png", folder: "Elsewhere", bytes: png(2) });
    const n = await createNote(v.a, "Proj/Readme", "![[Proj/img/x.png]] ![](Proj/img/x.png) ![[y.png]]");
    const r = await foldersRoute.PATCH(json("PATCH", "/api/folders", { from: "Proj", to: "Archive/Proj" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ moved: 1, attachments: 1, updatedLinks: 1 });
    const paths = (await listAttachments(v.a, null)).items.map((i) => i.path).sort();
    expect(paths).toEqual(["Archive/Proj/img/x.png", "Elsewhere/y.png"]);
    expect((await noteRow(v.a, n.id)).content).toBe("![[Archive/Proj/img/x.png]] ![](Archive/Proj/img/x.png) ![[y.png]]");
  });

  it("refuses a folder move that would collide with an attachment already there", async () => {
    await uploadAttachment(v.a, { name: "x.png", folder: "A", bytes: png(1) });
    await uploadAttachment(v.a, { name: "x.png", folder: "B", bytes: png(2) });
    await expectHttpError(renameFolderWithAttachments(v.a, "A", "B"), 409);
    // Rolled back as a whole.
    const [row] = await db.select({ path: attachment.path }).from(attachment).where(and(eq(attachment.vaultId, v.a), eq(attachment.path, "A/x.png")));
    expect(row?.path).toBe("A/x.png");
  });
});

describeDb("importing an image from a link", () => {
  const v = useVaults();
  let dir = "";
  let server: Server;
  let port = 0;
  const hits: string[] = [];
  // The local test server stands in for the web; tests allow only its loopback address.
  const allowLocal = (a: string) => a !== "127.0.0.1" && isBlockedAddress(a);
  const resolve = (map: Record<string, string>) => async (host: string) => {
    const address = map[host];
    if (!address) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    return [{ address, family: address.includes(":") ? 6 : 4 }];
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "nexus-attach-url-"));
    process.env.NEXUS_DATA_DIR = dir;
    server = createServer((req, res) => {
      const url = (req.url ?? "").split("?")[0];
      hits.push(url);
      if (url === "/cat.png") return res.writeHead(200, { "content-type": "image/png" }).end(Buffer.from(png(7)));
      if (url === "/page.html") return res.writeHead(200, { "content-type": "text/html" }).end("<html>hi</html>");
      if (url === "/fake.png") return res.writeHead(200, { "content-type": "image/png" }).end("not an image, just text");
      if (url === "/to-private") return res.writeHead(302, { location: "http://10.0.0.5/secret.png" }).end();
      if (url === "/to-cat") return res.writeHead(301, { location: "/cat.png" }).end();
      if (url === "/loop") return res.writeHead(302, { location: "/loop" }).end();
      if (url === "/big.png") {
        res.writeHead(200, { "content-type": "image/png" });
        const chunk = Buffer.alloc(1024 * 1024, 1);
        let sent = 0;
        const send = () => {
          while (sent < 30 && res.write(chunk)) sent++;
          if (sent < 30) res.once("drain", send);
          else res.end();
        };
        res.on("error", () => {});
        return send();
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as AddressInfo).port;
  });
  beforeEach(async () => {
    await db.delete(attachment).where(inArray(attachment.vaultId, [v.a, v.b]));
    hits.length = 0;
    Object.assign(current, { vaultId: v.a, userId: v.userId });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await rm(dir, { recursive: true, force: true });
  });

  const opts = () => ({ resolve: resolve({ "images.test": "127.0.0.1" }), isBlocked: allowLocal, allowAnyPort: true });

  it("downloads an image into the folder, named after the link", async () => {
    const info = await importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/cat.png?x=1`, folder: "Web" }, opts());
    expect(info).toMatchObject({ path: "Web/cat.png", mime: "image/png", size: 256 });
    const again = await importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/to-cat`, folder: "Web" }, opts());
    expect(again.path).toBe("Web/cat.png"); // same bytes, same path: the existing file
  });

  it("refuses names that resolve to internal addresses (default policy)", async () => {
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/cat.png` }, { resolve: resolve({ "images.test": "127.0.0.1" }), allowAnyPort: true }), 403);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "http://meta.test/latest" }, { resolve: resolve({ "meta.test": "169.254.169.254" }) }), 403);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "http://v6.test/x.png" }, { resolve: resolve({ "v6.test": "::ffff:127.0.0.1" }) }), 403);
    expect(hits).toEqual([]);
  });

  it("refuses IP-literal hosts in every spelling, other schemes, ports and credentials", async () => {
    for (const url of ["http://127.0.0.1/x.png", "http://2130706433/x.png", "http://0x7f.1/x.png", "http://017700000001/x.png", "http://[::1]/x.png", "http://[::ffff:7f00:1]/x.png", "http://10.1.2.3/x.png", "http://0.0.0.0/x.png"])
      await expectHttpError(importAttachmentFromUrl(v.a, { url }), 403);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "file:///etc/passwd" }), 400);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "gopher://x.test/" }), 400);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "http://x.test:22/x.png" }), 400);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "http://user:pw@x.test/x.png" }), 400);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: "not a url" }), 400);
  });

  it("checks every redirect again and stops redirect loops", async () => {
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/to-private` }, opts()), 403);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/loop` }, opts()), 502);
    expect(hits.filter((h) => h === "/loop").length).toBe(4);
  });

  it("keeps only real images and caps the size", async () => {
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/page.html` }, opts()), 415);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/fake.png` }, opts()), 415);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/big.png` }, opts()), 413);
    await expectHttpError(importAttachmentFromUrl(v.a, { url: `http://images.test:${port}/nope.png` }, opts()), 502);
    expect((await listAttachments(v.a, null)).items).toEqual([]);
  });

  it("POST /api/attachments/import-url refuses an internal address", async () => {
    const r = await importRoute.POST(json("POST", "/api/attachments/import-url", { url: "http://127.0.0.1/x.png" }));
    expect(r.status).toBe(403);
    const bad = await importRoute.POST(json("POST", "/api/attachments/import-url", { url: "" }));
    expect(bad.status).toBe(400);
  });

  it("GET /api/images/remote refuses an internal address and a bad link", async () => {
    const get = (q: string) => remoteImageRoute.GET(new Request(`http://localhost/api/images/remote${q}`));
    for (const u of ["http://127.0.0.1/x.png", "http://169.254.169.254/latest/meta-data", "http://[::1]/x.png"])
      expect((await get(`?url=${encodeURIComponent(u)}`)).status, u).toBe(403);
    for (const q of ["", "?url=", "?url=ftp%3A%2F%2Fx.example%2Fa.png", "?url=http%3A%2F%2Fx.example%3A5432%2F"])
      expect((await get(q)).status, q).toBe(400);
  });

  it("blocks the reserved ranges", () => {
    for (const a of ["127.0.0.1", "10.0.0.1", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:7f00:1::", "2001:0:4136::", "ff02::1", "not-an-ip"])
      expect(isBlockedAddress(a), a).toBe(true);
    for (const a of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "2a00:1450:4001::200e"]) expect(isBlockedAddress(a), a).toBe(false);
  });
});
