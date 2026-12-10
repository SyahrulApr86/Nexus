import { ApiError, createApi } from "@/api/client";

type Call = { url: string; init: RequestInit };

function setup(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return r!;
  });
  const api = createApi({
    baseUrl: () => "https://nexus.example.com",
    cookie: async () => "better-auth.session_token=abc",
    vault: () => "11111111-1111-4111-8111-111111111111",
    fetch: fetchImpl as unknown as typeof fetch,
  });
  return { api, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("createApi", () => {
  it("sends the session cookie, the vault header and JSON, never browser credentials", async () => {
    const { api, calls } = setup([json({ id: "n1", updatedAt: "t2" })]);
    await api.save("n1", "hello", "t1");
    const { url, init } = calls[0];
    expect(url).toBe("https://nexus.example.com/api/notes/n1");
    expect(init.method).toBe("PATCH");
    expect(init.credentials).toBe("omit");
    expect(init.headers).toMatchObject({
      Cookie: "better-auth.session_token=abc",
      "x-nexus-vault": "11111111-1111-4111-8111-111111111111",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual({ content: "hello", baseUpdatedAt: "t1" });
  });

  it("maps a 401 to a session error", async () => {
    const { api } = setup([json({ error: "Unauthorized" }, 401)]);
    await expect(api.tree()).rejects.toMatchObject({ status: 401 });
  });

  it("keeps the body of a 409 so the caller can merge", async () => {
    const { api } = setup([json({ error: "Conflict", note: { id: "n1", content: "theirs", updatedAt: "t3" } }, 409)]);
    const err = (await api.save("n1", "mine", "t1").catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(err.data).toMatchObject({ note: { content: "theirs" } });
  });

  it("shows the server's sentence, not its error code, when both are sent", async () => {
    const { api } = setup([json({ error: "not_found", message: "The provider doesn’t know that model or address." }, 404)]);
    await expect(api.tree()).rejects.toMatchObject({ status: 404, message: "The provider doesn’t know that model or address." });
    const plain = setup([json({ error: "Note not found" }, 404)]);
    await expect(plain.api.tree()).rejects.toMatchObject({ message: "Note not found" });
  });

  it("reports a network failure as offline (status 0)", async () => {
    const { api } = setup([new TypeError("Network request failed")]);
    await expect(api.tree()).rejects.toMatchObject({ status: 0 });
  });

  it("encodes search parameters", async () => {
    const { api, calls } = setup([json({ hits: [], hasMore: false, suggestion: null, fuzzy: false, terms: ["a b"] })]);
    const r = await api.search("a b", { sort: "modified" });
    expect(calls[0].url).toBe("https://nexus.example.com/api/search?q=a+b&sort=modified");
    expect(r.terms).toEqual(["a b"]);
  });
});
