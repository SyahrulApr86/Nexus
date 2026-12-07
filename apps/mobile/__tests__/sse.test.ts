import { SseParser } from "@/live/sse";

describe("SseParser", () => {
  it("parses events split across chunks", () => {
    const out: { event: string; data: string; id?: string }[] = [];
    const p = new SseParser((e) => out.push(e));
    p.push("id: 7\nevent: chan");
    p.push("ges\ndata: {\"changes\":[]}\n\n: heartbeat\n\nevent: ready\ndata: {}\n\n");
    expect(out).toEqual([
      { event: "changes", data: '{"changes":[]}', id: "7" },
      { event: "ready", data: "{}" },
    ]);
  });

  it("joins multi-line data and defaults the event name to message", () => {
    const out: { event: string; data: string }[] = [];
    const p = new SseParser((e) => out.push(e));
    p.push("data: a\r\ndata: b\r\n\r\n");
    expect(out).toEqual([{ event: "message", data: "a\nb" }]);
  });

  it("reports retry and ignores events without data", () => {
    const out: unknown[] = [];
    const p = new SseParser((e) => out.push(e));
    p.push("retry: 3000\n\nevent: x\n\n");
    expect(out).toEqual([]);
    expect(p.retry).toBe(3000);
  });
});
