/**
 * Search snippets arrive as plain text with matches wrapped in << >>. They are split into text and
 * mark segments and rendered as React text nodes, never as HTML, so a note containing markup
 * (or a stray "<<") cannot inject anything.
 *
 * A pair the engine made has no other "<<" inside and touches its match on at least one side: a
 * word match is "<<word>>", and a /regex/ match that starts or ends with a space (/ foo/, /foo\s/)
 * is "<< foo>>" or "<<foo >>". So "cout << x" or "y >> z" in the note text, spaced out on both
 * sides, stays text. If the engine switches to the control characters U+0002 / U+0003 as
 * delimiters (no note text contains them), those are used instead.
 */

export type Segment = { text: string; mark: boolean };

const CTRL_OPEN = "\u0002";
const CTRL_CLOSE = "\u0003";

/** `<<` opens a mark and `>>` closes it; an unpaired or spaced-out marker stays as literal text. */
export function parseSnippet(snippet: string): Segment[] {
  const out: Segment[] = [];
  const push = (text: string, mark: boolean) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.mark === mark) last.text += text;
    else out.push({ text, mark });
  };
  const ctrl = snippet.includes(CTRL_OPEN);
  const [OPEN, CLOSE] = ctrl ? [CTRL_OPEN, CTRL_CLOSE] : ["<<", ">>"];
  const blank = (c: string | undefined) => c === undefined || /\s/.test(c);
  let i = 0;
  let open = snippet.indexOf(OPEN, i);
  while (open !== -1) {
    const from = open + OPEN.length;
    const close = snippet.indexOf(CLOSE, from);
    if (close === -1) break;
    const inner = snippet.indexOf(OPEN, from);
    if (!ctrl && inner !== -1 && inner < close) {
      // A later "<<" is nearer the ">>": this one is note text.
      open = inner;
      continue;
    }
    if (ctrl || !blank(snippet[from]) || (close > from && !blank(snippet[close - 1]))) {
      push(snippet.slice(i, open), false);
      push(snippet.slice(from, close), true);
      i = close + CLOSE.length;
      open = snippet.indexOf(OPEN, i);
    } else open = snippet.indexOf(OPEN, open + 1);
  }
  push(ctrl ? snippet.slice(i).replaceAll(CLOSE, "") : snippet.slice(i), false);
  return out;
}

/** The marked words of a hit's snippets, lowercased: what the engine matched, stems and typos included. */
export function markedWords(snippets: readonly string[]): string[] {
  const out = new Set<string>();
  for (const s of snippets) for (const p of parseSnippet(s)) if (p.mark && p.text.trim()) out.add(p.text.trim().toLowerCase());
  return [...out];
}

export function Snippet({ text }: { text: string }) {
  return (
    <span className="mt-1 line-clamp-2 block text-[13px] leading-5 text-muted">
      {parseSnippet(text).map((p, i) =>
        p.mark ? (
          <mark key={i} className="rounded-sm bg-hl px-0.5 text-fg">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}
