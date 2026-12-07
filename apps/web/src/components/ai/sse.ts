/*
 * A small server-sent-events reader for the assistant's reply stream (POST, so EventSource does not
 * apply). Feed it decoded text as it arrives; it returns every complete event. Only the fields the
 * server sends are handled: `event:` and one or more `data:` lines, blocks split by a blank line.
 */

export type SseEvent = { event: string; data: string };

export class SseReader {
  private buf = "";

  push(chunk: string): SseEvent[] {
    this.buf += chunk.replace(/\r\n?/g, "\n");
    const out: SseEvent[] = [];
    let at: number;
    while ((at = this.buf.indexOf("\n\n")) !== -1) {
      const block = this.buf.slice(0, at);
      this.buf = this.buf.slice(at + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? "" : line.slice(colon + 1);
        if (value.startsWith(" ")) value = value.slice(1);
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length) out.push({ event, data: data.join("\n") });
    }
    return out;
  }
}
