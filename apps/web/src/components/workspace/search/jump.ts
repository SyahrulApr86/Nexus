/**
 * Jump-to-match: a search hit opens its note and the note's editor (or reading view) selects and
 * scrolls to the first occurrence of the query's terms.
 *
 * Same hand-over as heading links (src/lib/markdown/fragment-nav.ts): the terms wait here, keyed by
 * note id, until that note's view mounts or, when it is already on screen, is told. A pending jump
 * expires after a few seconds so a later, unrelated open never moves the caret.
 */

import { EditorView } from "@codemirror/view";
import { findFirstMatch } from "./fold";

const TTL = 8_000;
let pending: { noteId: string; terms: string[]; at: number } | null = null;
const listeners = new Set<() => void>();

export function queueJump(noteId: string, terms: readonly string[]) {
  const t = [...new Set(terms.map((x) => x.trim()).filter(Boolean))];
  if (!t.length) {
    // Nothing to jump to, and an older jump to this or another note must not fire instead.
    pending = null;
    return;
  }
  pending = { noteId, terms: t, at: Date.now() };
  for (const fn of listeners) fn();
}

/**
 * Hands the terms waiting for `noteId` to `reveal`; they are consumed once `reveal` finds the match,
 * so a view whose text has not arrived yet leaves them for the next attempt. False when nothing
 * was revealed.
 */
export function consumeJump(noteId: string | undefined, reveal: (terms: string[]) => boolean): boolean {
  if (!pending || !noteId || pending.noteId !== noteId) return false;
  if (Date.now() - pending.at > TTL) {
    pending = null;
    return false;
  }
  if (!reveal(pending.terms)) return false;
  pending = null;
  return true;
}

export function onJump(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Select the first match in the editor and scroll it to the middle. False when there is none. */
export function revealMatchInEditor(view: EditorView, terms: readonly string[]): boolean {
  const m = findFirstMatch(view.state.doc.toString(), terms);
  if (!m) return false;
  view.dispatch({
    selection: { anchor: m.from, head: m.to },
    effects: EditorView.scrollIntoView(m.from, { y: "center" }),
    userEvent: "select.search",
  });
  view.focus();
  return true;
}

/**
 * Reading view: select the first match in `root` (outside embedded notes) and scroll it to the
 * middle. False when there is none.
 */
export function revealMatchInElement(root: HTMLElement, terms: readonly string[]): boolean {
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(".embed-body, script, style") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text);
    starts.push(text.length);
    text += (n as Text).data;
  }
  const m = findFirstMatch(text, terms);
  if (!m) return false;
  const locate = (pos: number, end: boolean) => {
    let i = nodes.length - 1;
    while (i > 0 && (end ? starts[i] >= pos : starts[i] > pos)) i--;
    return { node: nodes[i], offset: Math.min(pos - starts[i], nodes[i].data.length) };
  };
  const a = locate(m.from, false);
  const b = locate(m.to, true);
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  const el = a.node.parentElement;
  el?.scrollIntoView({ block: "center" });
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return true;
}
