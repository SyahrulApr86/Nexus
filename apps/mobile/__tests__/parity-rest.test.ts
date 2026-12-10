import { createApi } from "@/api/client";
import { attachmentsApi } from "@/api/attachments";
import { bookmarksApi } from "@/api/bookmarks";
import { linksApi } from "@/api/links";
import { moveItem } from "@/lib/order";

type Call = { url: string; init: RequestInit };

function setup(responses: Response[]) {
  const calls: Call[] = [];
  const api = createApi({
    baseUrl: () => "https://nexus.example.com",
    cookie: async () => "better-auth.session_token=abc",
    vault: () => null,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return responses.shift()!;
    }) as unknown as typeof fetch,
  });
  return { api, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const body = (c: Call) => JSON.parse(String(c.init.body));

describe("moveItem", () => {
  const list = ["a", "b", "c", "d"];
  it("moves up, down, to the ends, clamped", () => {
    expect(moveItem(list, 2, 1)).toEqual(["a", "c", "b", "d"]);
    expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(list, 1, 99)).toEqual(["a", "c", "d", "b"]);
  });
  it("returns the same list when nothing moves", () => {
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 0, -5)).toBe(list);
    expect(moveItem(list, 9, 0)).toBe(list);
  });
});

describe("parity API calls", () => {
  it("imports an image from a web link into a folder, and into the root without one", async () => {
    const info = { id: "a1", path: "Assets/p.png", mime: "image/png", size: 3 };
    const { api, calls } = setup([json(info, 201), json(info, 201)]);
    const a = attachmentsApi(api);
    expect(await a.importUrl("https://example.com/p.png", "Assets")).toEqual(info);
    await a.importUrl("https://example.com/p.png", "");
    expect(calls[0].url).toBe("https://nexus.example.com/api/attachments/import-url");
    expect(calls[0].init.method).toBe("POST");
    expect(body(calls[0])).toEqual({ url: "https://example.com/p.png", folder: "Assets" });
    expect(body(calls[1])).toEqual({ url: "https://example.com/p.png" });
  });

  it("lists unlinked mentions and links one", async () => {
    const { api, calls } = setup([json([{ id: "m1", path: "B", name: "B", context: "about A" }]), json({ ok: true })]);
    const l = linksApi(api);
    expect(await l.mentions("n1")).toHaveLength(1);
    await l.linkMention("n1", "m1");
    expect(calls[0].url).toBe("https://nexus.example.com/api/notes/n1/mentions");
    expect(calls[1].init.method).toBe("POST");
    expect(body(calls[1])).toEqual({ sourceId: "m1" });
  });

  it("sends the whole bookmark order when one moves", async () => {
    const { api, calls } = setup([json([])]);
    await bookmarksApi(api).reorder(moveItem(["x", "y", "z"], 2, 0));
    expect(calls[0].init.method).toBe("PATCH");
    expect(body(calls[0])).toEqual({ order: ["z", "x", "y"] });
  });
});
