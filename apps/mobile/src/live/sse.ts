export type SseEvent = { event: string; data: string; id?: string };

/**
 * Incremental text/event-stream parser (the WHATWG rules the workspace's EventSource follows):
 * fields per line, a blank line dispatches, `data` lines join with "\n", comments start with ":".
 * React Native has no EventSource, so the stream is read with expo/fetch and fed in here.
 */
export class SseParser {
  private buf = "";
  private event = "";
  private data: string[] = [];
  private id: string | undefined;
  retry: number | undefined;

  constructor(private readonly onEvent: (e: SseEvent) => void) {}

  push(chunk: string) {
    this.buf += chunk;
    for (;;) {
      const m = /\r\n|\r|\n/.exec(this.buf);
      if (!m) break;
      // A lone \r at the very end may be the first half of \r\n: wait for the next chunk.
      if (m[0] === "\r" && m.index === this.buf.length - 1) break;
      const line = this.buf.slice(0, m.index);
      this.buf = this.buf.slice(m.index + m[0].length);
      this.line(line);
    }
  }

  private line(line: string) {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.event = value;
    else if (field === "data") this.data.push(value);
    else if (field === "id") this.id = value;
    else if (field === "retry" && /^\d+$/.test(value)) this.retry = Number(value);
  }

  private dispatch() {
    if (this.data.length) {
      const e: SseEvent = { event: this.event || "message", data: this.data.join("\n") };
      if (this.id !== undefined) e.id = this.id;
      this.onEvent(e);
    }
    this.event = "";
    this.data = [];
    this.id = undefined;
  }
}
