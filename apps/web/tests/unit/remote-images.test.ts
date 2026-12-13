import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REMOTE_IMAGE_LIMITS, remoteImage } from "@/lib/attachments/remote-images";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
let server: Server;
let origin = "";
let hits: string[] = [];
let active = 0;
let most = 0;
const test = { allowAnyPort: true, isBlocked: () => false };

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "";
    hits.push(path);
    const send = (type: string, body: Uint8Array | string) => res.writeHead(200, { "content-type": type }).end(body);
    if (path.startsWith("/slow")) {
      most = Math.max(most, ++active);
      setTimeout(() => {
        active--;
        send("image/png", new Uint8Array(PNG));
      }, 30);
    } else if (path === "/page.png") send("image/png", "<html>not an image</html>");
    else if (path === "/lies") send("text/html", new Uint8Array(PNG));
    else if (path === "/a.svg") send("image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg"/>');
    else if (path === "/big.png") send("image/png", new Uint8Array(REMOTE_IMAGE_LIMITS.fileBytes + 1));
    else if (path.startsWith("/fill")) {
      const b = new Uint8Array(REMOTE_IMAGE_LIMITS.fileBytes);
      b.set(PNG);
      send("image/png", b);
    } else if (path === "/gone.png") res.writeHead(404).end();
    else send("image/png", new Uint8Array(PNG));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  hits = [];
});

describe("remote images", () => {
  it("passes on what the bytes are, not what the other site says", async () => {
    expect(await remoteImage("u1", `${origin}/lies`, test)).toMatchObject({ mime: "image/png", inline: true });
    expect(await remoteImage("u1", `${origin}/a.svg`, test)).toMatchObject({ mime: "image/svg+xml", inline: false });
    await expect(remoteImage("u1", `${origin}/page.png`, test)).rejects.toMatchObject({ status: 415 });
    await expect(remoteImage("u1", `${origin}/big.png`, test)).rejects.toMatchObject({ status: 413 });
  });

  it("downloads an image once per user, also when asked twice at the same time", async () => {
    const url = `${origin}/once.png`;
    await Promise.all([remoteImage("u2", url, test), remoteImage("u2", url, test)]);
    await remoteImage("u2", url, test);
    expect(hits).toEqual(["/once.png"]);
    await remoteImage("u3", url, test);
    expect(hits).toHaveLength(2);
  });

  it("remembers a failure for a while", async () => {
    for (let i = 0; i < 3; i++) await expect(remoteImage("u4", `${origin}/gone.png`, test)).rejects.toMatchObject({ status: 502 });
    expect(hits).toHaveLength(1);
  });

  it("downloads a few at a time per user, and all of them in the end", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => remoteImage("u5", `${origin}/slow${i}`, test)));
    expect(all).toHaveLength(20);
    expect(most).toBe(REMOTE_IMAGE_LIMITS.parallel);
  });

  it("stays within its memory budget, dropping the least recently used", async () => {
    const fits = Math.floor(REMOTE_IMAGE_LIMITS.cacheBytes / REMOTE_IMAGE_LIMITS.fileBytes);
    await remoteImage("u6", `${origin}/fill-first`, test);
    await remoteImage("u6", `${origin}/fill-second`, test);
    for (let i = 2; i < fits; i++) await remoteImage("u6", `${origin}/fill-${i}`, test);
    await remoteImage("u6", `${origin}/fill-first`, test); // used again: the second is now the oldest
    await remoteImage("u6", `${origin}/fill-last`, test);
    hits = [];
    await remoteImage("u6", `${origin}/fill-first`, test);
    expect(hits).toEqual([]);
    await remoteImage("u6", `${origin}/fill-second`, test);
    expect(hits).toEqual(["/fill-second"]);
  });

  it("refuses internal addresses with the production checks", async () => {
    await expect(remoteImage("u7", "http://127.0.0.1/x.png")).rejects.toMatchObject({ status: 403 });
    await expect(remoteImage("u7", `${origin}/x.png`)).rejects.toMatchObject({ status: 400 }); // a port other than 80 or 443
    expect(hits).toEqual([]);
  });
});
