"use client";

import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  keymap,
  placeholder,
} from "@codemirror/view";
import { defaultKeymap, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { typewriter } from "./focus/typewriter"; // focus
import { syntaxHighlighting, indentOnInput, bracketMatching } from "@codemirror/language";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type CompletionContext,
} from "@codemirror/autocomplete";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { livePreview } from "./live-preview";
import {
  codeBlocks,
  frontmatterBand,
  highlightDecorations,
  linkDecorations,
  noteHighlight,
  noteTheme,
  tagDecorations,
  type LinkTitle,
} from "@nexus/editor/note-extensions";
import { isMac } from "./ui";
/* render: heading and block links (follow, autocomplete, "Copy block link") */
import { useState } from "react";
import { revealFragment } from "./live-preview";
import { Menu, type MenuAnchor, type MenuItem } from "./ui";
import { api } from "./api";
import { blockTargetAt, extractBlockIds, newBlockId } from "@nexus/core/markdown";
import { extractHeadings } from "@nexus/core/markdown";
import { onFragment, parseFragment, queueFragment, takeFragment } from "@/lib/markdown/fragment-nav";
import { consumeJump, onJump, revealMatchInEditor } from "./search/jump";
/* end render */
/* attachments-ui: paste and drop uploads, image previews, attachment links */
import { useAttachments } from "./attachments/context";
import { attachmentUploads } from "./attachments/editor-uploads";
import { imageEmbeds, refreshImages } from "./attachments/image-embeds";
import { uploadFolder } from "./attachments/model";
/* end attachments-ui */
/* collab-editor: live collaboration binding */
import { bindCollab, collabExtensions, collabSlots } from "./collab/binding";
/* end collab-editor */

export type EditorHandle = {
  scrollToLine: (line: number) => void;
  focus: () => void;
  /* templates-properties: insert at the cursor (templates) and rewrite frontmatter (properties) */
  /** The caret's offset in the note text. */
  cursor: () => number;
  /** Replace a range as one undoable edit, past any edit filters; `select` puts the caret there (new text offsets). */
  apply: (change: { from: number; to: number; insert: string }, select?: number) => void;
  /* end templates-properties */
  /* render: "Copy block link" (or "Copy link to heading") for the caret's line, for a palette command */
  copyBlockLink: () => void;
  /** What the caret's line links as: its heading, its block, or nothing (a blank line, frontmatter). */
  blockLinkKind: () => "heading" | "block" | "none";
  /* end render */
};

type Props = {
  initial: string;
  label: string;
  onChange: (content: string) => void;
  noteNames: () => string[];
  tagNames: () => string[];
  exists: (target: string) => boolean;
  onOpenLink: (target: string, newTab: boolean) => void;
  onOpenTag: (tag: string) => void;
  handleRef?: React.RefObject<EditorHandle | null>;
  /** templates-properties: extra extensions, read when the editor mounts (it is keyed to remount). */
  extensions?: Extension[];
  /* attachments-ui: the note's path, for "same folder as the note" uploads */
  notePath?: string;
  /* collab-editor: the note to bind to the live session, when the collab service is reachable */
  noteId?: string;
  /* end collab-editor */
};

const searchPhrases = EditorState.phrases.of({
  next: "Next",
  previous: "Previous",
  all: "Select all",
  "match case": "Match case",
  regexp: "Regex",
  "by word": "Whole word",
  replace: "Replace",
  "replace all": "Replace all",
  close: "Close",
  Find: "Find",
});

/** A shortcut in the platform's words, as the app's tooltips show it: "Mod+Click" is "Ctrl+click" or "⌘-click". */
function keyLabel(keys: string, mac = isMac()) {
  const parts = keys
    .split("+")
    .map((k) => (k === "Mod" ? (mac ? "\u2318" : "Ctrl") : !mac ? k : k === "Alt" ? "\u2325" : k === "Shift" ? "\u21e7" : k === "Enter" ? "\u21a9" : k));
  if (parts.at(-1) === "Click") return `${parts.slice(0, -1).join(mac ? "" : "+")}${mac ? "-" : "+"}click`;
  return parts.join(mac ? "" : "+");
}
const noopSubscribe = () => () => {};

const linkTitle: LinkTitle = ({ target, shown, exists }) =>
  exists
    ? `${target ? "Open" : "Go to"} ${shown}: ${keyLabel("Mod+Click")}, or ${keyLabel("Alt+Enter")} at the caret`
    : `${target} is not created yet. ${keyLabel("Mod+Click")}, or ${keyLabel("Alt+Enter")} at the caret, creates it`;

/*
 * live-sync: the parent remounts the editor when the server text replaces what it showed (a change
 * made elsewhere). The caret, focus and scroll position are handed from the old view to the new one,
 * clamped to the new text, so the update does not throw the reader back to the top.
 */
const REMOUNT_HANDOFF_MS = 1_500;
const handoff = new Map<string, { anchor: number; head: number; focused: boolean; scroll: number; at: number }>();
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight) return e;
  }
  return null;
}
/* end live-sync */

export function Editor({ initial, label, onChange, noteNames, tagNames, exists, onOpenLink, onOpenTag, handleRef, extensions, notePath, noteId }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const labelSlot = useRef(new Compartment());
  /* collab-editor */
  const collab = useRef(collabSlots());
  /* end collab-editor */
  const hintId = useId();
  // Platform is client-only; the server snapshot uses the Ctrl wording.
  const mac = useSyncExternalStore(noopSubscribe, isMac, () => false);
  const cb = useRef({ onChange, noteNames, tagNames, exists, onOpenLink, onOpenTag });
  useEffect(() => {
    cb.current = { onChange, noteNames, tagNames, exists, onOpenLink, onOpenTag };
  });

  /* attachments-ui: a link or embed that names an attachment is not a missing note; following it opens the file */
  const att = useAttachments();
  const attRef = useRef({ att, notePath });
  useEffect(() => {
    attRef.current = { att, notePath };
    const a = att;
    if (!a) return;
    cb.current.exists = (t) => exists(t) || !!a.lookup(t);
    cb.current.onOpenLink = (t, newTab) => {
      const file = exists(t) ? null : a.lookup(t);
      if (file) a.open(file.path, newTab ? "tab" : "current");
      else onOpenLink(t, newTab);
    };
  });
  // New or deleted files change which embeds resolve: redraw the previews.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: refreshImages.of(null) });
  }, [att?.lookup]);
  /* end attachments-ui */

  /* render: heading and block links */
  const [blockMenu, setBlockMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[] } | null>(null);
  const lastPointer = useRef({ type: "mouse", button: 0, at: 0 });
  /** Follow a link; a "#Heading" or "#^id" fragment scrolls the opened note (or this one) to it. */
  const followRef = useRef<(target: string, newTab: boolean, fragment?: string) => void>(() => {});
  /** The caret's block or heading as a link, copied; a block without an id gets one first. */
  const copyBlockLinkRef = useRef<(view: EditorView, pos: number) => void>(() => {});
  useEffect(() => {
    followRef.current = (target, newTab, fragment) => {
      const f = parseFragment(fragment);
      const view = viewRef.current;
      if (!f) {
        if (target) cb.current.onOpenLink(target, newTab);
        return;
      }
      if (!target) {
        if (view) revealFragment(view, f);
        return;
      }
      void api
        .resolve(target)
        .then((r) => {
          if (r.id && r.id === noteId && !newTab && view && revealFragment(view, f)) return;
          if (r.id) queueFragment(r.id, f);
          cb.current.onOpenLink(target, newTab);
        })
        .catch(() => cb.current.onOpenLink(target, newTab));
    };
    copyBlockLinkRef.current = (view, pos) => {
      const notify = (message: string, error?: boolean) => attRef.current.att?.notify(message, error);
      const doc = view.state.doc.toString();
      const t = blockTargetAt(doc, view.state.doc.lineAt(pos).number - 1);
      if (t.kind === "none") return;
      const name = (notePath ? notePath.slice(notePath.lastIndexOf("/") + 1) : label.replace(/, note text$/, "")).replace(/\.md$/i, "");
      let link: string;
      if (t.kind === "heading") link = `[[${name}#${t.text}]]`;
      else {
        const id = t.id ?? newBlockId(doc);
        if (!t.id) {
          const line = view.state.doc.line(t.line + 1);
          view.dispatch({
            changes: { from: line.to, insert: `${/\s$/.test(line.text) ? "" : " "}^${id}` },
            userEvent: "input.blockid",
          });
        }
        link = `[[${name}#^${id}]]`;
      }
      navigator.clipboard.writeText(link).then(
        () => notify(t.kind === "heading" ? "Heading link copied" : "Block link copied"),
        () => notify("Couldn’t copy the link. Check the browser’s clipboard permission.", true),
      );
    };
  });
  // A heading or block link that opened this note: scroll to it once the view exists. Deferred a
  // tick, so a development double mount reveals on the view that stays.
  useEffect(() => {
    let timer = 0;
    const show = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const view = viewRef.current;
        const f = view ? takeFragment(noteId) : null;
        if (view && f) revealFragment(view, f);
      }, 0);
    };
    show();
    const off = onFragment(show);
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [noteId]);
  /* end render */
  // A search hit that opened this note: select the first match of the query's terms.
  useEffect(() => {
    let timer = 0;
    const show = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const view = viewRef.current;
        if (view) consumeJump(noteId, (terms) => revealMatchInEditor(view, terms));
      }, 0);
    };
    show();
    const off = onJump(show);
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [noteId]);

  useEffect(() => {
    if (!host.current) return;

    const linkCompletion = (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/\[\[[^\]\n|#]*/);
      if (!m) return null;
      const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
      return {
        from: m.from + 2,
        options: cb.current.noteNames().map((name) => ({
          label: name,
          type: "text",
          apply: after === "]]" ? name : `${name}]]`,
        })),
        validFor: /^[^\]\n|#]*$/,
      };
    };

    /* render: `[[Note#` offers that note's headings, `[[Note#^` its block ids (`[[#` this note's) */
    const notes = new Map<string, { at: number; text: Promise<string | null> }>();
    const noteText = (target: string) => {
      const key = target.toLowerCase();
      const hit = notes.get(key);
      if (hit && Date.now() - hit.at < 15_000) return hit.text;
      const text = api
        .resolve(target)
        .then(async (r) => (r.id ? (await api.get(r.id)).content : null))
        .catch(() => null);
      notes.set(key, { at: Date.now(), text });
      return text;
    };
    const fragmentCompletion = async (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/\[\[[^\]\n|#]*#\^?[^\]\n|#^]*/);
      if (!m) return null;
      const inner = m.text.slice(2);
      const hash = inner.indexOf("#");
      const target = inner.slice(0, hash).trim();
      const block = inner[hash + 1] === "^";
      const content = target ? await noteText(target) : ctx.state.doc.toString();
      if (content === null || ctx.aborted) return null;
      const close = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]" ? "" : "]]";
      return {
        from: m.from + 2 + hash + 1 + (block ? 1 : 0),
        options: block
          ? extractBlockIds(content).map((b) => ({ label: b.id, detail: b.text, type: "text", apply: `${b.id}${close}` }))
          : extractHeadings(content).map((h) => ({
              label: h.text,
              detail: `Heading ${h.level}`,
              type: "text",
              apply: `${h.text}${close}`,
            })),
        validFor: /^[^\]\n|#^]*$/,
      };
    };
    /* end render */

    const tagCompletion = (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/(^|[\s(])#[\p{L}\p{N}_\-/]*/u);
      if (!m) return null;
      const hash = m.text.indexOf("#");
      return {
        from: m.from + hash + 1,
        options: cb.current.tagNames().map((tag) => ({ label: tag, type: "keyword" })),
        validFor: /^[\p{L}\p{N}_\-/]*$/u,
      };
    };

    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          /* collab-editor: CodeMirror history in REST mode, yCollab (and its undo) while live */
          collabExtensions(collab.current),
          /* end collab-editor */
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightSelectionMatches(),
          EditorView.lineWrapping,
          noteTheme,
          placeholder("Start writing. Type [[ to link a note."),
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          syntaxHighlighting(noteHighlight),
          autocompletion({ override: [linkCompletion, fragmentCompletion /* render */, tagCompletion], icons: false }),
          linkDecorations(() => cb.current.exists, linkTitle),
          tagDecorations,
          highlightDecorations,
          codeBlocks,
          frontmatterBand,
          /* render: links carry their fragment; rendered callouts resolve notes, tags and images */
          livePreview({
            loadEmbed: async (target) => {
              const result = await api.resolve(target);
              return result.id ? api.get(result.id) : null;
            },
            openLink: (target, newTab, fragment) => followRef.current(target, newTab, fragment),
            exists: () => cb.current.exists,
            openTag: (tag) => cb.current.onOpenTag(tag),
            attachments: () => attRef.current.att?.lookup,
          }),
          /* end render */
          /* attachments-ui */
          imageEmbeds(() => attRef.current.att?.lookup ?? (() => null)),
          attachmentUploads(() => {
            const a = attRef.current.att;
            if (!a) return null;
            return {
              upload: (file) => a.upload(file, uploadFolder(a.settings, attRef.current.notePath)),
              importUrl: (url) => a.importUrl(url, uploadFolder(a.settings, attRef.current.notePath)),
              notify: (message, error) => a.notify(message, error),
              offer: (message, action) => a.offer(message, action),
              format: a.settings.linkFormat,
            };
          }),
          /* end attachments-ui */
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...completionKeymap, indentWithTab]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange(u.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            mousedown(e) {
              if (!(e.ctrlKey || e.metaKey)) return false;
              const el = e.target as HTMLElement;
              const link = el.closest<HTMLElement>("[data-target]");
              /* render: follow with the fragment; `[[#Heading]]` has no target */
              if (link && (link.dataset.target || link.dataset.fragment)) {
                e.preventDefault();
                followRef.current(link.dataset.target ?? "", e.shiftKey, link.dataset.fragment || undefined);
                return true;
              }
              /* end render */
              const tag = el.closest<HTMLElement>("[data-tag]");
              if (tag?.dataset.tag) {
                e.preventDefault();
                cb.current.onOpenTag(tag.dataset.tag);
                return true;
              }
              return false;
            },
          }),
          /* render: the editor's context menu (right click, the Menu key, Shift+F10 or a long press).
             Shift+right click keeps the browser's own menu (spelling); so does a long press that
             selected text, for the selection handles. A long press with nothing selected opens this
             menu, so a phone without a keyboard can still copy a block link. */
          EditorView.domEventHandlers({
            pointerdown(e) {
              lastPointer.current = { type: e.pointerType, button: e.button, at: Date.now() };
              return false;
            },
            contextmenu(e, view) {
              const p = lastPointer.current;
              const recent = Date.now() - p.at < 1000;
              const byTouch = recent && (p.type === "touch" || p.type === "pen");
              if (e.shiftKey) return false;
              if (byTouch) {
                const dom = document.getSelection();
                const domSelected = !!dom && !dom.isCollapsed && view.contentDOM.contains(dom.anchorNode);
                if (domSelected || !view.state.selection.main.empty) return false;
              }
              const byPointer = recent && (p.button === 2 || byTouch);
              let pos = view.state.selection.main.head;
              if (byPointer) {
                const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
                const sel = view.state.selection.main;
                if (at !== null && !(at >= sel.from && at <= sel.to)) {
                  view.dispatch({ selection: { anchor: at } });
                  pos = at;
                }
              }
              const caret = view.coordsAtPos(pos);
              // A long press opens the menu below the line, clear of the finger.
              const anchor: MenuAnchor = byTouch
                ? { x: e.clientX, y: (caret?.bottom ?? e.clientY) + 8 }
                : byPointer
                  ? { x: e.clientX, y: e.clientY }
                  : { x: caret?.left ?? 0, y: caret?.bottom ?? 0 };
              if (byTouch) {
                // The finger lifting must not move focus out of the menu or pick an item: drop the
                // mouse events a browser may still send for that touch.
                const until = Date.now() + 700;
                const drop = (ev: MouseEvent) => {
                  if (Date.now() > until) return;
                  ev.preventDefault();
                  ev.stopPropagation();
                };
                for (const type of ["mousedown", "mouseup", "click"]) document.addEventListener(type, drop as EventListener, true);
                window.setTimeout(() => {
                  for (const type of ["mousedown", "mouseup", "click"]) document.removeEventListener(type, drop as EventListener, true);
                }, 700);
              }
              const sel = view.state.selection.main;
              const selected = view.state.sliceDoc(sel.from, sel.to);
              const target = blockTargetAt(view.state.doc.toString(), view.state.doc.lineAt(pos).number - 1);
              const notify = (message: string, error?: boolean) => attRef.current.att?.notify(message, error);
              const copy = (cut: boolean) =>
                navigator.clipboard.writeText(selected).then(
                  () => {
                    if (cut) view.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: "delete.cut" });
                  },
                  () => notify(`Couldn’t ${cut ? "cut" : "copy"}. Use ${isMac() ? "⌘" : "Ctrl+"}${cut ? "X" : "C"} instead.`, true),
                );
              e.preventDefault();
              setBlockMenu({
                anchor,
                items: [
                  { label: "Cut", shortcut: "Mod+X", disabled: !selected, onSelect: () => void copy(true) },
                  { label: "Copy", shortcut: "Mod+C", disabled: !selected, onSelect: () => void copy(false) },
                  {
                    label: "Paste",
                    shortcut: "Mod+V",
                    onSelect: () =>
                      void navigator.clipboard.readText().then(
                        (text) => view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true }),
                        () => notify(`Couldn’t paste here. Use ${isMac() ? "⌘V" : "Ctrl+V"} instead.`, true),
                      ),
                  },
                  "separator",
                  {
                    label: target.kind === "heading" ? "Copy link to heading" : "Copy block link",
                    disabled: target.kind === "none",
                    onSelect: () => copyBlockLinkRef.current(view, pos),
                  },
                ],
              });
              return true;
            },
          }),
          /* end render */
          EditorView.contentAttributes.of({
            spellcheck: "true",
            autocapitalize: "sentences",
            "aria-multiline": "true",
            "aria-describedby": hintId,
          }),
          labelSlot.current.of(EditorView.contentAttributes.of({ "aria-label": label })),
          searchPhrases,
          typewriter(), // focus: typewriter mode keeps the caret line centred (src/components/workspace/focus)
          extensions ?? [],
        ],
      }),
    });

    viewRef.current = view;
    /* live-sync: pick up where the previous view of this note left off */
    const prev = noteId ? handoff.get(noteId) : undefined;
    if (noteId) handoff.delete(noteId);
    if (prev && Date.now() - prev.at < REMOUNT_HANDOFF_MS) {
      const len = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(prev.anchor, len), head: Math.min(prev.head, len) } });
      if (prev.focused) view.focus();
      requestAnimationFrame(() => {
        const sp = view.dom.isConnected ? scrollParent(view.dom) : null;
        if (sp) sp.scrollTop = prev.scroll;
      });
    }
    /* end live-sync */
    /* collab-editor */
    const releaseCollab = noteId ? bindCollab(view, noteId, collab.current) : () => {};
    /* end collab-editor */
    return () => {
      viewRef.current = null;
      releaseCollab(); // collab-editor: unbind before the view goes
      view.destroy();
    };
    // The editor is keyed by note id by the parent; `initial` only seeds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* live-sync: record the caret, focus and scroll while the view is still in the page. A layout
     effect's cleanup runs before React removes the DOM; by the time the view is destroyed it has
     already lost focus and its scroll container. */
  useLayoutEffect(
    () => () => {
      const view = viewRef.current;
      if (!view || !noteId) return;
      const sel = view.state.selection.main;
      handoff.set(noteId, {
        anchor: sel.anchor,
        head: sel.head,
        focused: view.hasFocus,
        scroll: scrollParent(view.dom)?.scrollTop ?? 0,
        at: Date.now(),
      });
    },
    // noteId is fixed for a mounted editor (the parent keys it by note).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Keep the accessible name current when the note is renamed.
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: labelSlot.current.reconfigure(EditorView.contentAttributes.of({ "aria-label": label })),
    });
  }, [label]);

  // Handle contract: set while mounted (and whenever the parent hands over a ref), reset to null
  // on unmount or ref change if it is still ours, so a closed pane never receives focus calls.
  useEffect(() => {
    if (!handleRef) return;
    const handle: EditorHandle = {
      focus: () => viewRef.current?.focus(),
      scrollToLine: (line: number) => {
        const view = viewRef.current;
        if (!view) return;
        const l = view.state.doc.line(Math.min(line + 1, view.state.doc.lines));
        view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: "start", yMargin: 80 }) });
        view.focus();
      },
      /* templates-properties */
      cursor: () => viewRef.current?.state.selection.main.head ?? 0,
      apply: (change, select) => {
        const view = viewRef.current;
        if (!view) return;
        const to = Math.min(change.to, view.state.doc.length);
        view.dispatch({
          changes: { from: Math.min(change.from, to), to, insert: change.insert },
          selection: select === undefined ? undefined : { anchor: select },
          scrollIntoView: select !== undefined,
          // Programmatic: frontmatter guards (properties-extension.tsx) must not block it.
          filter: false,
          userEvent: "input.properties",
        });
      },
      /* end templates-properties */
      /* render */
      copyBlockLink: () => {
        const view = viewRef.current;
        if (view) copyBlockLinkRef.current(view, view.state.selection.main.head);
      },
      blockLinkKind: () => {
        const view = viewRef.current;
        if (!view) return "none";
        return blockTargetAt(view.state.doc.toString(), view.state.doc.lineAt(view.state.selection.main.head).number - 1).kind;
      },
      /* end render */
    };
    handleRef.current = handle;
    return () => {
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [handleRef]);

  return (
    <>
      <div ref={host} />
      {/* render */}
      {blockMenu && (
        <Menu anchor={blockMenu.anchor} items={blockMenu.items} label="Editor actions" onClose={() => setBlockMenu(null)} />
      )}
      {/* end render */}
      <p id={hintId} className="sr-only">
        Tab indents. To leave the editor, press Escape, then Tab. {mac ? "Shift+Option+M" : "Ctrl+M"} switches Tab to
        moving focus. {mac ? "Option+Return" : "Alt+Enter"} opens the link at the caret.
      </p>
    </>
  );
}
