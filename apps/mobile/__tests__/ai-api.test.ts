import { AiError, aiErrorOf, dispatchChatEvent, streamChat, type StreamHandlers } from "@/api/ai";

const handlers = () => {
  const got: unknown[][] = [];
  const h = {} as StreamHandlers;
  for (const k of ["meta", "text", "tool", "proposal", "notice", "error", "done"] as const) h[k] = ((...a: unknown[]) => got.push([k, ...a])) as never;
  return { h, got };
};

/** A fetch whose body arrives in the given chunks, the way expo/fetch streams it. */
const streamingResponse = (chunks: string[], status = 200) => {
  const enc = new TextEncoder();
  let i = 0;
  return jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(chunks.join("")),
    body: {
      getReader: () => ({
        read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true, value: undefined }),
      }),
    },
  }));
};

describe("assistant stream", () => {
  it("routes each server event to its handler and skips malformed ones", () => {
    const { h, got } = handlers();
    dispatchChatEvent("text", '{"delta":"Hi"}', h);
    dispatchChatEvent("tool", '{"name":"search_notes","label":"Searched notes"}', h);
    dispatchChatEvent("text", "not json", h);
    dispatchChatEvent("error", '{"message":"Daily limit reached","code":"daily_cap"}', h);
    dispatchChatEvent("done", '{"messageId":"m1"}', h);
    expect(got).toEqual([
      ["text", "Hi"],
      ["tool", { name: "search_notes", label: "Searched notes" }],
      ["error", "Daily limit reached", "daily_cap"],
      ["done", "m1"],
    ]);
  });

  it("reads a reply split across chunks, with the session and vault headers", async () => {
    const { h, got } = handlers();
    const fetch = streamingResponse([
      'event: meta\ndata: {"conversationId":"c1","userMessageId":"u1","title":"Plan"}\n\nevent: te',
      'xt\ndata: {"delta":"Hel"}\n\nevent: text\ndata: {"delta":"lo"}\n\n',
      'event: proposal\ndata: {"proposal":{"id":"p1","tool":"update_note"}}\n\nevent: done\ndata: {"messageId":"m1"}\n\n',
    ]);
    await streamChat({ serverUrl: "https://n.example", cookie: "s=1", vault: "v1", fetch: fetch as never }, { message: "hi" }, h, new AbortController().signal);
    const [url, init] = (fetch.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }]);
    expect(url).toBe("https://n.example/api/ai/chat");
    expect(init.headers.Cookie).toBe("s=1");
    expect(init.headers["x-nexus-vault"]).toBe("v1");
    expect(JSON.parse(init.body)).toEqual({ message: "hi" });
    expect(got.map((g) => g[0])).toEqual(["meta", "text", "text", "proposal", "done"]);
    expect(got.filter((g) => g[0] === "text").map((g) => g[1]).join("")).toBe("Hello");
  });

  it("throws the server's words before the reply starts (no key, daily cap)", async () => {
    const fetch = streamingResponse(['{"error":"no_key","message":"Add your API key in Settings → AI."}'], 400);
    await expect(
      streamChat({ serverUrl: "https://n.example", cookie: "", vault: null, fetch: fetch as never }, { message: "hi" }, handlers().h, new AbortController().signal),
    ).rejects.toMatchObject({ message: "Add your API key in Settings → AI.", code: "no_key", status: 400 });
  });

  it("returns quietly when stopped", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const fetch = jest.fn(async () => {
      throw new Error("aborted");
    });
    await expect(streamChat({ serverUrl: "x", cookie: "", vault: null, fetch: fetch as never }, { message: "hi" }, handlers().h, ctl.signal)).resolves.toBeUndefined();
  });
});

describe("assistant errors", () => {
  it("keeps the server's message and known codes, and words the rest", () => {
    expect(aiErrorOf(429, { error: "daily_cap", message: "You reached today’s limit." })).toMatchObject({ code: "daily_cap", message: "You reached today’s limit." });
    expect(aiErrorOf(401, {}).message).toBe("Your session ended. Sign in again.");
    expect(aiErrorOf(500, { message: "stack trace" }).message).toBe("Nexus couldn’t finish that. Try again in a moment.");
    expect(aiErrorOf(429, {}).message).toBe("Too many requests. Wait a moment.");
    expect(aiErrorOf(400, { error: "something odd" })).toEqual(expect.any(AiError));
  });
});
