/**
 * The note editor's look and its always-on decorations, shared by the web editor
 * (apps/web/src/components/workspace/editor.tsx) and the mobile editor's DOM component: the
 * theme (CSS variables from the host page), syntax highlighting, code and frontmatter bands, and
 * the [[link]], #tag and ==highlight== marks.
 */
import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { HighlightStyle, syntaxTree } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { frontmatterEnd } from "./live-preview";

/* Note text is the document: Literata on a ~70ch measure. Chrome stays in the UI face. */
export const noteTheme = EditorView.theme({
  "&": { backgroundColor: "transparent", color: "var(--fg)", fontSize: "17px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-note)", lineHeight: "1.7", overflow: "visible" },
  ".cm-content": { padding: "4px 0 45vh", caretColor: "var(--accent)" },
  ".cm-line": { padding: "0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "var(--selection)" },
  ".cm-gutters": { display: "none" },
  ".cm-line.cm-codeblock": {
    fontFamily: "var(--font-code)",
    fontSize: "0.84em",
    lineHeight: "1.7",
    backgroundColor: "var(--code-bg)",
    padding: "0 16px",
  },
  ".cm-line.cm-codeblock.cm-codeblock-first": { paddingTop: "8px", borderTopLeftRadius: "8px", borderTopRightRadius: "8px" },
  ".cm-line.cm-codeblock.cm-codeblock-last": { paddingBottom: "8px", borderBottomLeftRadius: "8px", borderBottomRightRadius: "8px" },
  // Frontmatter is YAML, not note text: the code face on the same band as the reading view,
  // with markdown styling (setext headings, [links]) switched off inside it.
  ".cm-line.cm-frontmatter": {
    fontFamily: "var(--font-code)",
    fontSize: "0.84em",
    lineHeight: "1.7",
    color: "var(--muted)",
    backgroundColor: "var(--code-bg)",
    padding: "0 16px",
  },
  ".cm-line.cm-frontmatter *": {
    font: "inherit",
    color: "inherit",
    textDecoration: "none",
    backgroundColor: "transparent",
  },
  ".cm-line.cm-frontmatter.cm-frontmatter-first": { paddingTop: "8px", borderTopLeftRadius: "8px", borderTopRightRadius: "8px" },
  ".cm-line.cm-frontmatter.cm-frontmatter-last": { paddingBottom: "8px", borderBottomLeftRadius: "8px", borderBottomRightRadius: "8px" },
  // Markup characters ([[ ]], target|, == ==) recede in source, like # and list marks.
  ".cm-formatting, .cm-formatting *": { color: "var(--faint)" },
  ".cm-wikilink-ghost, .cm-wikilink-ghost *": { color: "var(--faint)" },
  // Off-palette CodeMirror defaults, mapped onto the tokens.
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "transparent", outline: "1px solid var(--accent)", borderRadius: "2px" },
  "&.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "transparent",
    textDecoration: "underline wavy var(--negative)",
    textUnderlineOffset: "3px",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--accent-soft)" },
  ".cm-searchMatch": { backgroundColor: "var(--mark-soft)", outline: "1px solid var(--mark)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--hl)" },
  // In-note find and replace panel (Ctrl/Cmd+F) in the app's tokens, both themes.
  ".cm-panels": { backgroundColor: "var(--frame)", color: "var(--fg)", borderColor: "var(--border)" },
  ".cm-panel.cm-search": { padding: "6px 40px 6px 8px", fontFamily: "var(--font-ui)", fontSize: "13px" },
  ".cm-textfield": {
    backgroundColor: "var(--sheet)",
    color: "var(--fg)",
    border: "1px solid var(--control)",
    borderRadius: "6px",
    fontSize: "13px",
    padding: "4px 8px",
  },
  ".cm-textfield:focus-visible": { outline: "2px solid var(--focus)", outlineOffset: "1px" },
  ".cm-button, .cm-button:active": {
    backgroundImage: "none",
    backgroundColor: "var(--sheet)",
    color: "var(--fg)",
    border: "1px solid var(--control)",
    borderRadius: "6px",
    fontSize: "13px",
    padding: "4px 10px",
  },
  ".cm-button:hover": { backgroundColor: "var(--hover)" },
  ".cm-panel.cm-search label": { fontSize: "13px", color: "var(--muted)" },
  ".cm-panel.cm-search input[type=checkbox]": { accentColor: "var(--accent)" },
  ".cm-panel.cm-search [name=close]": {
    color: "var(--faint)",
    width: "28px",
    height: "28px",
    top: "4px",
    right: "6px",
    borderRadius: "6px",
  },
});



/** Fenced and indented code blocks get the code face on a tinted band, line by line. */
const codeMid = Decoration.line({ class: "cm-codeblock" });
const codeFirst = Decoration.line({ class: "cm-codeblock cm-codeblock-first" });
const codeLast = Decoration.line({ class: "cm-codeblock cm-codeblock-last" });
const codeOnly = Decoration.line({ class: "cm-codeblock cm-codeblock-first cm-codeblock-last" });
export const codeBlocks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
    }
    build(view: EditorView) {
      const b = new RangeSetBuilder<Decoration>();
      let last = -1;
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
          from,
          to,
          enter: (node) => {
            if (node.name !== "FencedCode" && node.name !== "CodeBlock") return;
            const firstFrom = view.state.doc.lineAt(node.from).from;
            const lastFrom = view.state.doc.lineAt(node.to).from;
            for (let pos = node.from; pos <= node.to; ) {
              const line = view.state.doc.lineAt(pos);
              if (line.from > last) {
                const isFirst = line.from === firstFrom;
                const isLast = line.from === lastFrom;
                b.add(line.from, line.from, isFirst && isLast ? codeOnly : isFirst ? codeFirst : isLast ? codeLast : codeMid);
                last = line.from;
              }
              pos = line.to + 1;
            }
            return false;
          },
        });
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

/** A leading YAML frontmatter block gets the code band, line by line. */
const fmMid = Decoration.line({ class: "cm-frontmatter" });
const fmFirst = Decoration.line({ class: "cm-frontmatter cm-frontmatter-first" });
const fmLast = Decoration.line({ class: "cm-frontmatter cm-frontmatter-last" });
function frontmatterLines(state: EditorState): DecorationSet {
  const end = frontmatterEnd(state);
  if (!end) return Decoration.none;
  const b = new RangeSetBuilder<Decoration>();
  const last = state.doc.lineAt(end).number;
  for (let n = 1; n <= last; n++) b.add(state.doc.line(n).from, state.doc.line(n).from, n === 1 ? fmFirst : n === last ? fmLast : fmMid);
  return b.finish();
}
export const frontmatterBand = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = frontmatterLines(view.state);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.decorations = frontmatterLines(u.state);
    }
  },
  { decorations: (v) => v.decorations },
);

export const noteHighlight = HighlightStyle.define([
  // Headings in the interface face, set tight: Literata carries the prose, Hanken the structure.
  { tag: t.heading1, fontFamily: "var(--font-ui)", fontSize: "1.6em", fontWeight: "600", lineHeight: "1.25", letterSpacing: "-0.025em" },
  { tag: t.heading2, fontFamily: "var(--font-ui)", fontSize: "1.32em", fontWeight: "600", letterSpacing: "-0.02em" },
  { tag: t.heading3, fontFamily: "var(--font-ui)", fontSize: "1.1em", fontWeight: "600", letterSpacing: "-0.01em" },
  { tag: [t.heading4, t.heading5, t.heading6], fontFamily: "var(--font-ui)", fontWeight: "600" },
  { tag: t.strong, fontWeight: "650" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through", color: "var(--muted)" },
  { tag: t.link, color: "var(--accent-ink)" },
  { tag: t.url, color: "var(--faint)" },
  {
    tag: t.monospace,
    fontFamily: "var(--font-code)",
    fontSize: "0.84em",
    backgroundColor: "var(--code-bg)",
    borderRadius: "4px",
  },
  { tag: t.quote, color: "var(--muted)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--faint)" },
  // Code uses neutral steps only: blue means link, orange means tag, green means saved.
  { tag: t.keyword, color: "var(--muted)", fontWeight: "600" },
  { tag: t.operator, color: "var(--muted)" },
  { tag: [t.string, t.special(t.string)], color: "var(--fg)" },
  { tag: [t.number, t.bool], color: "var(--fg)" },
  { tag: t.atom, color: "var(--faint)" }, // task markers [ ] stay neutral
  { tag: t.comment, color: "var(--faint)", fontStyle: "italic" },
]);

/** True when `pos` sits inside inline code or a code block. */
export function inCode(view: EditorView, pos: number) {
  let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(view.state).resolveInner(pos, 1);
  for (; n; n = n.parent) if (/Code/.test(n.name)) return true;
  return false;
}

function decorator(matcher: MatchDecorator) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = matcher.createDeco(view);
      }
      update(u: ViewUpdate) {
        this.decorations = matcher.updateDeco(u, this.decorations);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

const formatting = Decoration.mark({ class: "cm-formatting" });
const highlightMark = Decoration.mark({ class: "cm-highlight" });



/** The tooltip of a [[link]]: the web app names its keyboard shortcuts, a phone says nothing. */
export type LinkTitle = (link: { target: string; shown: string; exists: boolean }) => string | undefined;

export const linkDecorations = (exists: () => (target: string) => boolean, linkTitle?: LinkTitle) =>
  decorator(
    new MatchDecorator({
      regexp: /!?\[\[([^\[\]\n]+?)\]\]/g,
      decorate: (add, from, to, m, view) => {
        if (inCode(view, from)) return;
        const target = m[1].split("|")[0].split("#")[0].trim();
        /* render: the "#Heading" or "#^id" part travels with the link */
        const hashAt = m[1].split("|")[0].indexOf("#");
        const fragment = hashAt === -1 ? "" : m[1].split("|")[0].slice(hashAt + 1).trim();
        // `[[#Rollback]]` is "Go to heading Rollback", `[[#^verify]]` "Go to block ^verify";
        // `[[Spec#^fields]]` opens "Spec › ^fields".
        const shown = !target
          ? `${fragment.startsWith("^") ? "block" : "heading"} ${fragment}`
          : fragment
            ? `${target} \u203a ${fragment}`
            : target;
        /* end render */
        const ok = !target || exists()(target);
        const open = m[0].startsWith("!") ? 3 : 2;
        const pipe = m[1].indexOf("|");
        const textFrom = pipe !== -1 && m[1].slice(pipe + 1).trim() ? from + open + pipe + 1 : from + open;
        const textTo = pipe !== -1 && textFrom === from + open ? from + open + pipe : to - 2;
        // Marks must be added in ascending order.
        add(from, textFrom, formatting);
        if (textTo > textFrom)
          add(
            textFrom,
            textTo,
            Decoration.mark({
              class: ok ? "cm-wikilink" : "cm-wikilink cm-wikilink-ghost",
              attributes: {
                "data-target": target,
                "data-fragment": fragment, // render
                role: "link",
                ...(linkTitle ? { title: linkTitle({ target, shown, exists: ok }) ?? "" } : {}),
              },
            }),
          );
        if (to - 2 > textTo) add(textTo, to - 2, formatting);
        add(to - 2, to, formatting);
      },
    }),
  );

export const tagDecorations = decorator(
  new MatchDecorator({
    regexp: /(^|[\s(])(#[\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu,
    decorate: (add, from, _to, m, view) => {
      const start = from + m[1].length;
      if (inCode(view, start)) return;
      add(start, start + m[2].length, Decoration.mark({ class: "cm-tag", attributes: { "data-tag": m[2].slice(1) } }));
    },
  }),
);

export const highlightDecorations = decorator(
  new MatchDecorator({
    regexp: /==([^=\n]+)==/g,
    decorate: (add, from, to, _m, view) => {
      if (inCode(view, from)) return;
      add(from, from + 2, formatting);
      add(from + 2, to - 2, highlightMark);
      add(to - 2, to, formatting);
    },
  }),
);
