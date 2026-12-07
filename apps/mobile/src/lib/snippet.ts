export type SnippetSegment = { text: string; mark: boolean };

/** A search snippet with the server's << >> match markers, as plain and marked runs. */
export function snippetSegments(snippet: string): SnippetSegment[] {
  const out: SnippetSegment[] = [];
  let rest = snippet;
  while (rest) {
    const open = rest.indexOf("<<");
    const close = open === -1 ? -1 : rest.indexOf(">>", open + 2);
    if (open === -1 || close === -1) {
      out.push({ text: rest, mark: false });
      break;
    }
    if (open > 0) out.push({ text: rest.slice(0, open), mark: false });
    out.push({ text: rest.slice(open + 2, close), mark: true });
    rest = rest.slice(close + 2);
  }
  return out;
}
