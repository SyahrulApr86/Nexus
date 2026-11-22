/**
 * Search snippets arrive as plain text with matches wrapped in << >>. They are split into text and
 * mark segments and rendered as React text nodes, never as HTML, so a note containing markup
 * (or a stray "<<") cannot inject anything.
 */

export type Segment = { text: string; mark: boolean };

/** `<<` opens a mark and `>>` closes it; an unpaired marker stays as literal text. */
export function parseSnippet(snippet: string): Segment[] {
  const out: Segment[] = [];
  const push = (text: string, mark: boolean) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.mark === mark) last.text += text;
    else out.push({ text, mark });
  };
  let i = 0;
  while (i < snippet.length) {
    const open = snippet.indexOf("<<", i);
    if (open === -1) break;
    const close = snippet.indexOf(">>", open + 2);
    if (close === -1) break;
    push(snippet.slice(i, open), false);
    push(snippet.slice(open + 2, close), true);
    i = close + 2;
  }
  push(snippet.slice(i), false);
  return out;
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
