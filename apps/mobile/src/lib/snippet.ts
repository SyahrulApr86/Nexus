import { MARK_START, MARK_STOP } from "@/api/types";

export type SnippetSegment = { text: string; mark: boolean };

/**
 * A search snippet as plain and marked runs. The server marks matches with U+0002/U+0003
 * (@nexus/core MARK_START/MARK_STOP); an older server used << >>, read the same way when no
 * control-character marker is present. An unclosed marker is dropped and its text kept plain.
 */
export function snippetSegments(snippet: string): SnippetSegment[] {
  const legacy = !snippet.includes(MARK_START) && snippet.includes("<<");
  const open = legacy ? "<<" : MARK_START;
  const close = legacy ? ">>" : MARK_STOP;
  const out: SnippetSegment[] = [];
  const push = (text: string, mark: boolean) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.mark === mark) last.text += text;
    else out.push({ text, mark });
  };
  let rest = snippet;
  while (rest) {
    const a = rest.indexOf(open);
    const b = a === -1 ? -1 : rest.indexOf(close, a + open.length);
    if (a === -1 || b === -1) {
      push(legacy ? rest : rest.split(MARK_START).join("").split(MARK_STOP).join(""), false);
      break;
    }
    push(rest.slice(0, a), false);
    push(rest.slice(a + open.length, b), true);
    rest = rest.slice(b + close.length);
  }
  return out;
}
