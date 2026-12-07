import { createApi } from "@/api/client";
import { attachmentsApi } from "@/api/attachments";
import { bookmarksApi } from "@/api/bookmarks";
import { historyApi } from "@/api/history";
import { sharesApi } from "@/api/shares";

type Call = { url: string; init: RequestInit };
const VAULT = "11111111-1111-4111-8111-111111111111";

function setup(responses: Response[]) {
  const calls: Call[] = [];
  const api = createApi({
    baseUrl: () => "https://nexus.example.com",
    cookie: async () => "better-auth.session_token=abc",
    vault: () => VAULT,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return responses.shift()!;
    }) as unknown as typeof fetch,
  });
  return { api, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const headers = (c: Call) => c.init.headers as Record<string, string>;

describe("feature API modules", () => {
  it("restores a revision with the base version and the chosen change", async () => {
    const { api, calls } = setup([json({ id: "n1", updatedAt: "t3" })]);
    await historyApi(api).restore("n1", "r1", { baseUpdatedAt: "t2", hunks: [1] });
    expect(calls[0].url).toBe("https://nexus.example.com/api/notes/n1/history/r1/restore");
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ baseUpdatedAt: "t2", hunks: [1] });
    expect(headers(calls[0])["x-nexus-vault"]).toBe(VAULT);
  });

  it("creates a share link with an expiry and revokes by id", async () => {
    const { api, calls } = setup([json({ id: "s1", noteId: "n1", createdAt: "c", expiresAt: null, url: "https://x/s/t" }), json({ ok: true })]);
    const s = sharesApi(api);
    const link = await s.create("n1", 7);
    expect(link.url).toBe("https://x/s/t");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ expiresInDays: 7 });
    await s.revoke("s1");
    expect(calls[1].url).toBe("https://nexus.example.com/api/shares/s1");
    expect(calls[1].init.method).toBe("DELETE");
  });

  it("adds and removes bookmarks by note id", async () => {
    const { api, calls } = setup([json({ noteId: "n1", path: "A", name: "A", position: 0 }), json({ ok: true })]);
    const b = bookmarksApi(api);
    await b.add("n1");
    await b.remove("n1");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ noteId: "n1" });
    expect(calls[1].url).toBe("https://nexus.example.com/api/bookmarks?noteId=n1");
  });

  it("uploads a file as multipart with the folder, without a JSON content type", async () => {
    const { api, calls } = setup([json({ id: "a1", path: "Attachments/photo.jpg", mime: "image/jpeg", size: 3 }, 201)]);
    const info = await attachmentsApi(api).upload({ uri: "file:///tmp/photo.jpg", name: "photo.jpg", mime: "image/jpeg" }, "Attachments");
    expect(info.path).toBe("Attachments/photo.jpg");
    expect(calls[0].init.body).toBeInstanceOf(FormData);
    expect(headers(calls[0])["Content-Type"]).toBeUndefined();
    expect(headers(calls[0]).Cookie).toBe("better-auth.session_token=abc");
  });

  it("renames an attachment with the web PATCH body and follows pages when listing", async () => {
    const { api, calls } = setup([
      json({ items: [{ id: "1", path: "a.png", mime: "image/png", size: 1 }], next: "a.png" }),
      json({ items: [{ id: "2", path: "b.png", mime: "image/png", size: 1 }], next: null }),
      json({ path: "Assets/a.png", updatedLinks: 2 }),
    ]);
    const a = attachmentsApi(api);
    expect((await a.all()).map((x) => x.path)).toEqual(["a.png", "b.png"]);
    expect(calls[1].url).toBe("https://nexus.example.com/api/attachments?after=a.png");
    expect(await a.rename("a.png", "Assets/a.png")).toEqual({ path: "Assets/a.png", updatedLinks: 2 });
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ path: "a.png", newPath: "Assets/a.png" });
  });

  it("gives an image view the file URL with the session and vault headers", async () => {
    const { api } = setup([]);
    expect(await attachmentsApi(api).source("Assets/a b.png")).toEqual({
      uri: "https://nexus.example.com/api/attachments/file?path=Assets%2Fa%20b.png",
      headers: { Cookie: "better-auth.session_token=abc", "x-nexus-vault": VAULT },
    });
  });
});
