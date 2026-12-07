"use dom";

import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { Decoration, EditorView, keymap, MatchDecorator, placeholder, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useDOMImperativeHandle, type DOMImperativeFactory } from "expo/dom";
import { useEffect, useRef, type Ref } from "react";
import type { EditorCommand, EditorTheme } from "./bridge";

/*
 * The note editor: CodeMirror 6 in a DOM component (a WebView on iOS and Android, a div on web),
 * the same engine as the web app so markdown behaves identically. The native screen owns saving,
 * navigation and the keyboard toolbar; this side owns text, selection and undo history.
 */

/** Bridge methods take JSON values; the native side calls them through EditorHandle (bridge.ts). */
type Handle = DOMImperativeFactory;

type Props = {
  ref?: Ref<Handle>;
  dom?: import("expo/dom").DOMProps;
  /** Text when the editor mounts. Later changes go through setDoc, never this prop. */
  initialDoc: string;
  noteNames: string[];
  theme: EditorTheme;
  /** Debounced: the full text after the user paused typing (and at once on blur). */
  onChange: (text: string) => Promise<void>;
  /** A tapped [[link]] (keyboard hidden) or one opened from the link's menu. */
  onOpenLink: (target: string) => Promise<void>;
  onFocusChange: (focused: boolean) => Promise<void>;
  /** The editor exists and its handle works; text that changed before this is sent again. */
  onReady: () => Promise<void>;
};

const fontUrl = (mod: unknown): string => {
  if (typeof mod === "string") return mod;
  const m = mod as { uri?: string; default?: string } | null;
  return m?.uri ?? m?.default ?? "";
};

const FONTS = [
  ["Literata", fontUrl(require("../../assets/fonts/Literata-Regular.ttf")), "400", "normal"],
  ["Literata", fontUrl(require("../../assets/fonts/Literata-Italic.ttf")), "400", "italic"],
  ["Literata", fontUrl(require("../../assets/fonts/Literata-SemiBold.ttf")), "600", "normal"],
  ["Hanken Grotesk", fontUrl(require("../../assets/fonts/HankenGrotesk-SemiBold.ttf")), "600", "normal"],
  ["JetBrains Mono", fontUrl(require("../../assets/fonts/JetBrainsMono-Regular.ttf")), "400", "normal"],
] as const;

const WIKILINK = /\[\[([^\[\]\n]+?)\]\]/g;
const TAG = /(^|[\s(])(#[\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

const linkMarks = new MatchDecorator({ regexp: WIKILINK, decoration: Decoration.mark({ class: "cm-wikilink" }) });
const tagMarks = new MatchDecorator({
  regexp: TAG,
  decorate: (add, from, _to, m) => {
    const start = from + m[1].length;
    add(start, start + m[2].length, Decoration.mark({ class: "cm-tag" }));
  },
});
const marks = ViewPlugin.fromClass(
  class {
    links: DecorationSet;
    tags: DecorationSet;
    constructor(view: EditorView) {
      this.links = linkMarks.createDeco(view);
      this.tags = tagMarks.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.links = linkMarks.updateDeco(u, this.links);
      this.tags = tagMarks.updateDeco(u, this.tags);
    }
  },
  { provide: (p) => [EditorView.decorations.of((v) => v.plugin(p)?.links ?? Decoration.none), EditorView.decorations.of((v) => v.plugin(p)?.tags ?? Decoration.none)] },
);

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontFamily: "Hanken Grotesk", fontSize: "1.6em", fontWeight: "600", letterSpacing: "-0.025em" },
  { tag: t.heading2, fontFamily: "Hanken Grotesk", fontSize: "1.32em", fontWeight: "600", letterSpacing: "-0.02em" },
  { tag: t.heading3, fontFamily: "Hanken Grotesk", fontSize: "1.1em", fontWeight: "600", letterSpacing: "-0.01em" },
  { tag: [t.heading4, t.heading5, t.heading6], fontFamily: "Hanken Grotesk", fontWeight: "600" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through", color: "var(--slate)" },
  { tag: t.link, color: "var(--accent-ink)" },
  { tag: t.url, color: "var(--fog)" },
  { tag: t.monospace, fontFamily: "JetBrains Mono", fontSize: "0.84em" },
  { tag: t.quote, color: "var(--slate)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--fog)" },
  { tag: t.atom, color: "var(--fog)" },
  { tag: t.comment, color: "var(--fog)", fontStyle: "italic" },
]);

/** The [[link]] under document position `pos`, if any. */
function linkAt(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(WIKILINK)) {
    const from = line.from + (m.index ?? 0);
    if (pos >= from && pos <= from + m[0].length) return m[1].split("|")[0].split("#")[0].trim() || null;
  }
  return null;
}

function cssVars(th: EditorTheme) {
  return {
    "--bg": th.background,
    "--text": th.text,
    "--slate": th.slate,
    "--fog": th.fog,
    "--accent": th.accent,
    "--accent-ink": th.accentInk,
    "--mark-ink": th.markInk,
    "--highlight": th.highlight,
    "--hairline": th.hairline,
    "--raised": th.raised,
    "--active": th.active,
  } as Record<string, string>;
}

export default function NoteEditor({ ref, initialDoc, noteNames, theme, onChange, onOpenLink, onFocusChange, onReady }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const names = useRef(noteNames);
  const cbs = useRef({ onChange, onOpenLink, onFocusChange, onReady });
  useEffect(() => {
    names.current = noteNames;
    cbs.current = { onChange, onOpenLink, onFocusChange, onReady };
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editable = useRef(new Compartment());

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const v = view.current;
    if (v) void cbs.current.onChange(v.state.doc.toString());
  };

  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = FONTS.map(
      ([family, url, weight, fstyle]) => `@font-face{font-family:"${family}";src:url("${url}");font-weight:${weight};font-style:${fstyle};font-display:block}`,
    ).join("\n");
    document.head.appendChild(style);
    document.documentElement.style.background = "var(--bg)";

    const completeLinks = (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/\[\[[^\]\n|#]*/);
      if (!m) return null;
      const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
      return {
        from: m.from + 2,
        options: names.current.map((name) => ({ label: name, type: "text", apply: after === "]]" ? name : `${name}]]` })),
        validFor: /^[^\]\n|#]*$/,
      };
    };

    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initialDoc,
        extensions: [
          history(),
          closeBrackets(),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(highlight),
          marks,
          EditorView.lineWrapping,
          // Through the theme, not page CSS: CodeMirror's base theme sets a monospace scroller font
          // with a higher specificity than a plain .cm-scroller rule.
          EditorView.theme({
            "&": { fontFamily: '"Literata", Georgia, serif', backgroundColor: "var(--bg)", color: "var(--text)" },
            "&.cm-focused": { outline: "none" },
            ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.7", overflow: "visible" },
            ".cm-content": { padding: "12px 20px 160px", caretColor: "var(--accent)", maxWidth: "46rem", margin: "0 auto" },
            ".cm-cursor, .cm-dropCursor": { borderLeft: "2px solid var(--accent)" },
            "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "var(--active)" },
            ".cm-placeholder": { color: "var(--fog)" },
            ".cm-tooltip": {
              backgroundColor: "var(--raised)",
              border: "1px solid var(--hairline)",
              borderRadius: "8px",
              color: "var(--text)",
              fontFamily: '"Hanken Grotesk", system-ui, sans-serif',
              fontSize: "15px",
              boxShadow: "0 16px 40px -12px rgb(0 0 0 / .42)",
              overflow: "hidden",
            },
            ".cm-tooltip.cm-tooltip-autocomplete > ul": { maxHeight: "40vh", fontFamily: "inherit" },
            ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "10px 14px", lineHeight: "24px" },
            ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
              backgroundColor: "var(--active)",
              color: "var(--text)",
              boxShadow: "inset 1px 0 0 var(--accent)",
            },
            ".cm-completionMatchedText": { textDecoration: "none", color: "var(--mark-ink)" },
          }),
          placeholder("Start writing…"),
          autocompletion({ override: [completeLinks], icons: false, activateOnTyping: true }),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap]),
          editable.current.of(EditorView.editable.of(true)),
          EditorView.contentAttributes.of({ "aria-label": "Note text", autocapitalize: "sentences", spellcheck: "true" }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(flush, 300);
            }
            if (u.focusChanged) {
              void cbs.current.onFocusChange(u.view.hasFocus);
              if (!u.view.hasFocus) flush();
            }
          }),
          EditorView.domEventHandlers({
            // Keyboard hidden: a tap on a [[link]] follows it. While typing, a tap only moves the cursor.
            mousedown: (e, v2) => {
              if (v2.hasFocus) return false;
              const pos = v2.posAtCoords({ x: e.clientX, y: e.clientY });
              const target = pos == null ? null : linkAt(v2.state, pos);
              if (!target) return false;
              e.preventDefault();
              void cbs.current.onOpenLink(target);
              return true;
            },
          }),
        ],
      }),
    });
    view.current = v;
    void cbs.current.onReady();
    return () => {
      flush();
      v.destroy();
      style.remove();
      view.current = null;
    };
    // Mount once: later text comes through setDoc so undo history and the cursor survive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useDOMImperativeHandle(
    ref as Ref<Handle>,
    () => ({
      setDoc: (...args) => {
        const text = typeof args[0] === "string" ? args[0] : "";
        const v = view.current;
        if (!v || v.state.doc.toString() === text) return;
        const head = Math.min(v.state.selection.main.head, text.length);
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: EditorSelection.cursor(head) });
      },
      exec: (...args) => {
        const cmd = args[0] as unknown as EditorCommand;
        const v = view.current;
        if (!v || !cmd) return;
        switch (cmd.type) {
          case "focus":
            v.focus();
            return;
          case "blur":
            v.contentDOM.blur();
            return;
          case "undo":
            undo(v);
            break;
          case "redo":
            redo(v);
            break;
          case "indent":
            indentMore(v);
            break;
          case "outdent":
            indentLess(v);
            break;
          case "insert":
            v.dispatch(v.state.replaceSelection(cmd.text));
            break;
          case "wrap":
            v.dispatch(
              v.state.changeByRange((r) => ({
                changes: [
                  { from: r.from, insert: cmd.before },
                  { from: r.to, insert: cmd.after },
                ],
                range: r.empty
                  ? EditorSelection.cursor(r.from + cmd.before.length)
                  : EditorSelection.range(r.from + cmd.before.length, r.to + cmd.before.length),
              })),
            );
            break;
          case "linePrefix": {
            const line = v.state.doc.lineAt(v.state.selection.main.head);
            const has = line.text.startsWith(cmd.prefix);
            v.dispatch({
              changes: has ? { from: line.from, to: line.from + cmd.prefix.length } : { from: line.from, insert: cmd.prefix },
            });
            break;
          }
        }
        v.focus();
      },
    }),
    [],
  );

  const fontSize = Math.round(17 * theme.fontScale);
  return (
    <div style={{ ...cssVars(theme), minHeight: "100%", background: "var(--bg)" }}>
      <style>{`
        html, body, #root { margin: 0; background: var(--bg); -webkit-text-size-adjust: 100%; }
        .cm-editor { font-size: ${fontSize}px; }
        .cm-wikilink { color: var(--accent-ink); }
        .cm-tag { color: var(--mark-ink); }
      `}</style>
      <div ref={host} />
    </div>
  );
}
