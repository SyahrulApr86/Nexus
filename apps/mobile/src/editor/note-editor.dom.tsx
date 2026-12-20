"use dom";

import "@nexus/editor/styles/note.css";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, historyKeymap, indentLess, indentMore, redo, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorSelection, EditorState, Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { blockTargetAt, diffText, newBlockId } from "@nexus/core/markdown";
import { imageEmbeds, refreshImages } from "@nexus/editor/attachments/image-embeds";
import { hotkeyAction, type HotkeyAction } from "./hotkeys";
import { bindCollab, collabExtensions, collabSlots } from "@nexus/editor/collab/binding";
import { collabSnapshot, configureCollab, setCollabHost, subscribeCollab } from "@nexus/editor/collab/session";
import { typewriter } from "@nexus/editor/focus/typewriter";
import { livePreview } from "@nexus/editor/live-preview";
import { createAttachmentLookup, kindOf, type AttachmentLookup, type AttachmentRef } from "@nexus/editor/markdown/attachments";
import { linkFailedImages, withRemoteImages } from "@nexus/editor/markdown/remote-images";
import { hydrateEmbeds } from "@nexus/editor/markdown/embeds-client";
import { configureMath, renderMath } from "@nexus/editor/markdown/math-client";
import { renderMermaid } from "@nexus/editor/markdown/mermaid-client";
import { renderPlantUml } from "@nexus/editor/markdown/plantuml-client";
import { attachDiagramZoom } from "@nexus/editor/markdown/diagram-zoom";
import { renderMarkdown } from "@nexus/editor/markdown/render";
import { toggleTaskAt } from "@nexus/editor/markdown/tasks";
import {
  codeBlocks,
  frontmatterBand,
  highlightDecorations,
  linkDecorations,
  noteHighlight,
  noteTheme,
  tagDecorations,
} from "@nexus/editor/note-extensions";
import { configureQueryClient, refreshQueries } from "@nexus/editor/query/client";
import { defineQueryElement } from "@nexus/editor/query/element";
import { useDOMImperativeHandle, type DOMImperativeFactory } from "expo/dom";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type Ref } from "react";
import {
  cssVariables,
  type CollabStatus,
  type EditorAttachment,
  type EditorCollab,
  type EditorCommand,
  type EditorMode,
  type EditorTheme,
  type QueryReply,
  type SocketCommand,
  type SocketEvent,
} from "./bridge";

/*
 * The note editor: the web app's CodeMirror editor (@nexus/editor) in a DOM component (a WebView on
 * iOS and Android, a div on web), so markdown, live preview, query blocks, embeds and collaboration
 * behave exactly as on the web. The native screen owns saving, navigation and the keyboard toolbar;
 * this side owns text, selection and undo history. Anything that needs the session cookie is asked
 * of the native side through the actions below.
 */

type Handle = DOMImperativeFactory;

type Props = {
  ref?: Ref<Handle>;
  dom?: import("expo/dom").DOMProps;
  noteId: string;
  /** Text when the editor mounts. Later changes go through setDoc, never this prop. */
  initialDoc: string;
  noteNames: string[];
  theme: EditorTheme;
  mode: EditorMode;
  attachments: EditorAttachment[];
  /** Live collaboration, or null to stay on REST saves. */
  collab: EditorCollab | null;
  /** Debounced: the full text after the user paused typing (and at once on blur). */
  onChange: (text: string) => Promise<void>;
  /** A followed [[link]]; `fragment` is what follows "#" (a heading or ^block). */
  onOpenLink: (target: string, fragment: string | null) => Promise<void>;
  onOpenUrl: (href: string) => Promise<void>;
  onOpenTag: (tag: string) => Promise<void>;
  /** An attachment the editor cannot show inline (PDF, audio, video, other files): the native viewer. */
  onOpenAttachment: (path: string) => Promise<void>;
  /** A heading or block link to put on the clipboard; `kind` "none" when the cursor is on neither. */
  onCopyLink: (link: string, kind: "heading" | "block" | "none") => Promise<void>;
  onFocusChange: (focused: boolean) => Promise<void>;
  /** An app shortcut from a hardware keyboard (see ./hotkeys): the native side navigates. */
  onHotkey: (action: HotkeyAction) => Promise<void>;
  /** The editor exists and its handle works; text that changed before this is sent again. */
  onReady: () => Promise<void>;
  /** An attachment as a data: URL, or null. */
  loadAttachment: (path: string, sha256: string | null) => Promise<string | null>;
  /** An image from another site as a data: URL (the server downloads it), or null. */
  loadRemoteImage: (href: string) => Promise<string | null>;
  /** An embedded note (![[Note]]) for the reading view: its id and text, or null. */
  loadNote: (target: string) => Promise<{ id: string; content: string } | null>;
  postQuery: (body: { source: string; since?: string }) => Promise<QueryReply>;
  /** For a task ticked in query results: read a note, then save it against the version read. */
  getNote: (id: string) => Promise<{ content: string; updatedAt: string }>;
  saveNote: (id: string, content: string, updatedAt: string) => Promise<{ status: number }>;
  socket: (command: SocketCommand) => Promise<void>;
  collabEnter: () => Promise<{ server: string; local: string } | null>;
  collabLeave: (text: string, reason: string, confirmed: string | null) => Promise<void>;
  collabStatus: (status: CollabStatus) => Promise<void>;
  notify: (message: string) => Promise<void>;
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
/** A 1×1 transparent image, shown until an attachment's bytes arrive. */
const PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** The placeholder of one image; the fragment says which, so `fillImages` finds it. */
const placeholderFor = (key: string) => `${PLACEHOLDER}#${encodeURIComponent(key)}`;

/**
 * Puts an image's bytes into every <img> that waits for them, callouts and embedded notes included
 * (their HTML is not drawn again). Null bytes: the image failed, which its own error handling shows.
 */
function fillImages(key: string, data: string | null) {
  const waiting = placeholderFor(key);
  for (const img of [...document.images]) {
    if (img.getAttribute("src") !== waiting) continue;
    if (data) img.src = data;
    else img.dispatchEvent(new Event("error"));
  }
}

/* ------------------------------------------------------------------ */
/* The collaboration socket, carried by the native side                */
/* ------------------------------------------------------------------ */

function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(text: string) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const sockets = new Map<number, BridgedSocket>();
let nextSocket = 1;
let sendSocket: (c: SocketCommand) => void = () => {};

/**
 * Enough of WebSocket for y-websocket: the frames go through the native side, which opens the real
 * socket with the session cookie (a WebView page cannot send it to the server's origin).
 */
class BridgedSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly id = nextSocket++;
  readyState = 0;
  binaryType = "arraybuffer";
  protocol = "";
  extensions = "";
  bufferedAmount = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  constructor(
    readonly url: string,
    protocols?: string | string[],
  ) {
    sockets.set(this.id, this);
    sendSocket({ op: "open", id: this.id, url, protocols: protocols === undefined ? undefined : ([] as string[]).concat(protocols) });
  }
  send(data: ArrayBuffer | ArrayBufferView) {
    if (this.readyState !== 1) return;
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    sendSocket({ op: "send", id: this.id, data: toBase64(bytes) });
  }
  close(code?: number, reason?: string) {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    sendSocket({ op: "close", id: this.id, code, reason });
  }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return false;
  }
}

function socketEvent(e: SocketEvent) {
  const s = sockets.get(e.id);
  if (!s) return;
  if (e.type === "open") {
    s.readyState = 1;
    s.onopen?.(new Event("open"));
  } else if (e.type === "message") {
    s.onmessage?.(new MessageEvent("message", { data: fromBase64(e.data).buffer }));
  } else if (e.type === "error") {
    s.onerror?.(new Event("error"));
  } else {
    s.readyState = 3;
    sockets.delete(e.id);
    s.onclose?.(new CloseEvent("close", { code: e.code, reason: e.reason, wasClean: e.code === 1000 }));
  }
}

/* ------------------------------------------------------------------ */
/* The editor                                                          */
/* ------------------------------------------------------------------ */

function linkAt(state: EditorState, pos: number): { target: string; fragment: string | null } | null {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(WIKILINK)) {
    const from = line.from + (m.index ?? 0);
    if (pos >= from && pos <= from + m[0].length) {
      const [path, ...rest] = m[1].split("|")[0].split("#");
      const target = path.trim();
      const fragment = rest.join("#").trim() || null;
      return target || fragment ? { target, fragment } : null;
    }
  }
  return null;
}

/** Note names as the server resolves links: by name or by path, case-insensitively. */
/** href prefix of an attachment the native side opens (a fragment, so nothing ever loads it). */
const ATTACHMENT_HREF = "#nx-attachment:";

/**
 * Audio and video in the reading view cannot play from the WebView (their bytes need the session
 * cookie): each becomes a card that opens the native player, like a PDF card.
 */
function mediaToCards(root: HTMLElement) {
  for (const m of root.querySelectorAll<HTMLMediaElement>("audio, video")) {
    const src = m.getAttribute("src") ?? "";
    if (!src.startsWith(ATTACHMENT_HREF)) continue;
    const path = decodeSafe(src.slice(ATTACHMENT_HREF.length));
    const a = document.createElement("a");
    a.href = src;
    a.className = "attachment-card";
    const name = document.createElement("span");
    name.className = "attachment-name";
    name.textContent = m.getAttribute("aria-label") || path.slice(path.lastIndexOf("/") + 1);
    const meta = document.createElement("span");
    meta.className = "attachment-meta";
    meta.textContent = m.tagName === "VIDEO" ? "Video, tap to play" : "Audio, tap to play";
    a.append(name, meta);
    m.replaceWith(a);
  }
}

function existsIn(names: readonly string[]) {
  const set = new Set(names.map((n) => n.toLowerCase()));
  return (target: string) => {
    const t = target.trim().toLowerCase().replace(/\.md$/, "");
    return set.has(t) || set.has(t.slice(t.lastIndexOf("/") + 1));
  };
}

export default function NoteEditor(props: Props) {
  const { ref, noteId, initialDoc, noteNames, theme, mode, attachments, collab } = props;
  const host = useRef<HTMLDivElement>(null);
  const reading = useRef<HTMLElement>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef(props);
  useEffect(() => {
    live.current = props;
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preview = useRef(new Compartment());
  const editable = useRef(new Compartment());
  const slots = useRef(collabSlots());
  const typewriterListeners = useRef(new Set<() => void>());
  const exists = useRef(existsIn(noteNames));
  const [text, setText] = useState(initialDoc);
  const [blobsVersion, setBlobsVersion] = useState(0);

  // Attachments: the lookup resolves names to files, the bytes come from the native side.
  const blobs = useRef(new Map<string, string>());
  const loading = useRef(new Set<string>());
  // Images from other sites by URL; null when one could not be loaded (it shows as a link).
  const remotes = useRef(new Map<string, string | null>());
  const lookup = useMemo<AttachmentLookup>(() => {
    const base = createAttachmentLookup(attachments);
    const remoteImage = (href: string) => {
      const known = remotes.current.get(href);
      if (known !== undefined) return known;
      remotes.current.set(href, placeholderFor(href));
      void live.current.loadRemoteImage(href).then((data) => {
        remotes.current.set(href, data);
        fillImages(href, data);
        view.current?.dispatch({ effects: refreshImages.of(null) });
        setBlobsVersion((v) => v + 1);
      });
      return placeholderFor(href);
    };
    return withRemoteImages((target) => {
      const ref = base(target);
      if (!ref) return null;
      const key = `${ref.path}\u0000${ref.sha256 ?? ""}`;
      const url = blobs.current.get(key);
      if (!url && kindOf(ref.mime) === "image" && !loading.current.has(key)) {
        loading.current.add(key);
        void live.current.loadAttachment(ref.path, ref.sha256 ?? null).then((data) => {
          if (!data) return;
          blobs.current.set(key, data);
          fillImages(key, data);
          view.current?.dispatch({ effects: refreshImages.of(null) });
          setBlobsVersion((v) => v + 1);
        });
      }
      // Files the editor cannot show inline link to the native viewer (see onReadingClick) instead
      // of a request the WebView could not authenticate.
      return { ...ref, url: url ?? (kindOf(ref.mime) === "image" ? placeholderFor(key) : `${ATTACHMENT_HREF}${encodeURIComponent(ref.path)}`) } satisfies AttachmentRef;
    }, remoteImage);
  }, [attachments]);
  const lookupRef = useRef(lookup);
  useEffect(() => {
    lookupRef.current = lookup;
    view.current?.dispatch({ effects: refreshImages.of(null) });
  }, [lookup]);

  useEffect(() => {
    exists.current = existsIn(noteNames);
  }, [noteNames]);

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const v = view.current;
    if (v) void live.current.onChange(v.state.doc.toString());
  };

  const openLink = (target: string, fragment?: string | null) => void live.current.onOpenLink(target, fragment ?? null);

  const previewExtensions = (on: boolean): Extension =>
    on
      ? [
          livePreview({
            loadEmbed: (target) => live.current.loadNote(target),
            openLink: (target, _newTab, fragment) => openLink(target, fragment),
            exists: () => exists.current,
            openTag: (tag) => void live.current.onOpenTag(tag),
            attachments: () => lookupRef.current,
          }),
          imageEmbeds(() => lookupRef.current),
        ]
      : [];

  // Mount once: later text comes through setDoc so undo history and the cursor survive.
  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = FONTS.map(
      ([family, url, weight, fstyle]) => `@font-face{font-family:"${family}";src:url("${url}");font-weight:${weight};font-style:${fstyle};font-display:block}`,
    ).join("\n");
    document.head.appendChild(style);
    document.documentElement.style.background = "var(--sheet)";
    // Links that leave the app open in the system browser, never inside the editor's WebView.
    const open = window.open;
    window.open = ((url?: string | URL) => {
      if (url) void live.current.onOpenUrl(String(url));
      return null;
    }) as typeof window.open;

    // App shortcuts from a hardware keyboard, in the capture phase so they win over the editor's keys
    // (Mod+E, Mod+S…), as on the web.
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = hotkeyAction(e);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === "save") flush();
      void live.current.onHotkey(action);
    };
    window.addEventListener("keydown", onKey, true);

    sendSocket = (c) => void live.current.socket(c);
    configureQueryClient({
      post: (body) => live.current.postQuery(body),
      getNote: (id) => live.current.getNote(id),
      saveNote: (id, content, updatedAt) => live.current.saveNote(id, content, updatedAt),
    });
    defineQueryElement();
    // MathML: drawn by the WebView itself, so KaTeX's stylesheet and fonts are not needed.
    configureMath({ output: "mathml" });

    const completeLinks = (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/\[\[[^\]\n|#]*/);
      if (!m) return null;
      const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
      return {
        from: m.from + 2,
        options: live.current.noteNames.map((name) => ({ label: name, type: "text", apply: after === "]]" ? name : `${name}]]` })),
        validFor: /^[^\]\n|#]*$/,
      };
    };

    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initialDoc,
        extensions: [
          collabExtensions(slots.current),
          closeBrackets(),
          EditorView.lineWrapping,
          noteTheme,
          // The phone's own measure and padding: the note fills the screen, the toolbar rides on the keyboard.
          // Prec.high: among themes the earlier one wins, so without it noteTheme's padding (4px 0) applies.
          Prec.high(EditorView.theme({
            "&": { fontSize: "inherit" },
            ".cm-content": { padding: "12px 20px 40vh", maxWidth: "46rem", margin: "0 auto" },
            ".cm-tooltip": {
              backgroundColor: "var(--raised)",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              color: "var(--fg)",
              fontFamily: "var(--font-ui)",
              fontSize: "15px",
              boxShadow: "0 16px 40px -12px rgb(0 0 0 / .42)",
              overflow: "hidden",
            },
            ".cm-tooltip.cm-tooltip-autocomplete > ul": { maxHeight: "40vh", fontFamily: "inherit" },
            ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "10px 14px", lineHeight: "24px" },
            ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
              backgroundColor: "var(--active)",
              color: "var(--fg)",
              boxShadow: "inset 1px 0 0 var(--accent)",
            },
            ".cm-completionMatchedText": { textDecoration: "none", color: "var(--mark-ink)" },
          })),
          placeholder("Start writing…"),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(noteHighlight),
          linkDecorations(() => exists.current),
          tagDecorations,
          highlightDecorations,
          codeBlocks,
          frontmatterBand,
          preview.current.of(previewExtensions(mode.livePreview)),
          typewriter({
            read: () => live.current.mode.typewriter,
            subscribe: (fn) => {
              typewriterListeners.current.add(fn);
              return () => typewriterListeners.current.delete(fn);
            },
          }),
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
              void live.current.onFocusChange(u.view.hasFocus);
              if (!u.view.hasFocus) flush();
            }
          }),
          EditorView.domEventHandlers({
            // Keyboard hidden: a tap on a [[link]] or #tag follows it. While typing, a tap only moves
            // the cursor (live preview follows rendered links itself, as on the web).
            mousedown: (e, v2) => {
              if (v2.hasFocus) return false;
              const el = e.target as HTMLElement;
              const tag = el.closest<HTMLElement>("[data-tag]")?.dataset.tag;
              if (tag) {
                e.preventDefault();
                void live.current.onOpenTag(tag);
                return true;
              }
              const pos = v2.posAtCoords({ x: e.clientX, y: e.clientY });
              const link = pos == null ? null : linkAt(v2.state, pos);
              if (!link) return false;
              e.preventDefault();
              openLink(link.target, link.fragment);
              return true;
            },
          }),
        ],
      }),
    });
    view.current = v;
    void live.current.onReady();
    return () => {
      flush();
      v.destroy();
      style.remove();
      window.open = open;
      window.removeEventListener("keydown", onKey, true);
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live preview on or off, without remounting.
  useEffect(() => {
    view.current?.dispatch({ effects: preview.current.reconfigure(previewExtensions(mode.livePreview)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode.livePreview]);

  // Typewriter scrolling follows the screen's switch.
  useEffect(() => {
    typewriterListeners.current.forEach((fn) => fn());
  }, [mode.typewriter]);

  // Reading view: no editing; the rendered note shows over the editor, which keeps its history.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: editable.current.reconfigure(EditorView.editable.of(!mode.reader)) });
    if (mode.reader) {
      flush();
      v.contentDOM.blur();
      setText(v.state.doc.toString());
    }
  }, [mode.reader]);

  // Live collaboration: the web app's session, with the socket carried by the native side.
  useEffect(() => {
    const v = view.current;
    if (!v || !collab) return;
    configureCollab({ url: () => collab.url, configured: () => collab.configured, WebSocket: BridgedSocket as unknown as typeof WebSocket });
    setCollabHost(
      {
        enter: () => live.current.collabEnter(),
        leave: (_id, docText, reason, confirmed) => void live.current.collabLeave(docText, reason, confirmed ?? null),
        notify: (message) => void live.current.notify(message),
      },
      { name: collab.name },
    );
    const report = () => {
      const s = collabSnapshot(noteId);
      void live.current.collabStatus({ state: s.state, peers: s.peers.filter((p) => !p.self).length, sync: s.sync });
    };
    const off = subscribeCollab(noteId, report);
    const release = bindCollab(v, noteId, slots.current);
    return () => {
      release();
      off();
      setCollabHost(null);
    };
  }, [collab, noteId]);

  useDOMImperativeHandle(
    ref as Ref<Handle>,
    () => ({
      setDoc: (...args) => {
        const next = typeof args[0] === "string" ? args[0] : "";
        const v = view.current;
        if (!v || v.state.doc.toString() === next) return;
        // The smallest edit, not a whole replace: live, it goes into the shared document as just
        // that change (a sheet's property or embed), so collaborators' typing elsewhere is kept.
        const change = diffText(v.state.doc.toString(), next);
        const head = v.state.selection.main.head;
        const mapped = head <= change.from ? head : head >= change.to ? head + change.insert.length - (change.to - change.from) : change.from + change.insert.length;
        v.dispatch({ changes: change, selection: EditorSelection.cursor(Math.min(mapped, next.length)) });
        if (live.current.mode.reader) setText(next);
      },
      socketEvent: (...args) => socketEvent(args[0] as unknown as SocketEvent),
      refreshQueries: () => refreshQueries(),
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
          case "copyBlockLink": {
            const doc = v.state.doc.toString();
            const t = blockTargetAt(doc, v.state.doc.lineAt(v.state.selection.main.head).number - 1);
            if (t.kind === "none") {
              void live.current.onCopyLink("", "none");
              return;
            }
            let link: string;
            if (t.kind === "heading") link = `[[${cmd.name}#${t.text}]]`;
            else {
              const id = t.id ?? newBlockId(doc);
              if (!t.id) {
                const line = v.state.doc.line(t.line + 1);
                v.dispatch({ changes: { from: line.to, insert: `${/\s$/.test(line.text) ? "" : " "}^${id}` }, userEvent: "input.blockid" });
              }
              link = `[[${cmd.name}#^${id}]]`;
            }
            void live.current.onCopyLink(link, t.kind);
            return;
          }
          case "scrollToLine": {
            const l = v.state.doc.line(Math.min(Math.max(0, cmd.line) + 1, v.state.doc.lines));
            v.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: "start", yMargin: 80 }) });
            return;
          }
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

  useEffect(() => {
    const rootStyle = document.documentElement.style;
    for (const [k, v] of Object.entries(cssVariables(theme))) rootStyle.setProperty(k, String(v));
    rootStyle.colorScheme = theme.scheme;
  }, [theme]);

  // The reading view's HTML: the web renderer, with this editor's link check and attachments.
  const html = mode.reader ? safeRender(text, existsIn(noteNames), lookup) : "";
  useEffect(() => {
    const root = reading.current;
    if (!mode.reader || !root) return;
    const signal = { cancelled: false };
    const draw = (el: HTMLElement) => {
      void renderMath(el, signal);
      void renderMermaid(el, signal);
      void renderPlantUml(el, signal);
    };
    mediaToCards(root);
    draw(root);
    const stopLinking = linkFailedImages(root);
    const stopZoom = attachDiagramZoom(root);
    void hydrateEmbeds(root, {
      load: (target) => live.current.loadNote(target),
      render: (md) => safeRender(md, exists.current, lookupRef.current),
      signal,
      onRendered: draw,
      chain: [noteId],
    });
    return () => {
      stopLinking();
      stopZoom();
      signal.cancelled = true;
    };
  }, [html, mode.reader, noteId, blobsVersion, theme]);

  const onReadingClick = (e: MouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el instanceof HTMLInputElement && el.type === "checkbox") {
      e.preventDefault();
      if (el.closest(".embed-body")) return; // embedded notes are read-only here
      const at = Number(el.closest("li[data-task-offset]")?.getAttribute("data-task-offset"));
      const v = view.current;
      if (!v) return;
      const before = v.state.doc.toString();
      const next = toggleTaskAt(before, at);
      if (next === before) return;
      v.dispatch({ changes: { from: 0, to: before.length, insert: next } });
      setText(next);
      flush();
      return;
    }
    const a = el.closest("a");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    e.preventDefault();
    if (href.startsWith(ATTACHMENT_HREF)) {
      void live.current.onOpenAttachment(decodeSafe(href.slice(ATTACHMENT_HREF.length).split("#")[0]));
    } else if (href.startsWith("#")) {
      const id = decodeSafe(href.slice(1));
      e.currentTarget.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" });
    } else if (href.startsWith("wikilink:")) {
      const [rawTarget, ...rest] = href.slice(9).split("#");
      openLink(decodeSafe(rawTarget).trim(), decodeSafe(rest.join("#")).trim() || null);
    } else if (href.startsWith("tag:")) {
      void live.current.onOpenTag(decodeSafe(href.slice(4)));
    } else if (/^(https?:|mailto:)/i.test(href)) {
      void live.current.onOpenUrl(href);
    }
  };

  const vars = cssVariables(theme);
  for (let i = 1; i <= 6; i++) vars[`--collab-${i}-soft`] = `color-mix(in srgb, var(--collab-${i}) ${theme.scheme === "dark" ? 22 : 18}%, transparent)`;
  const fontSize = Math.round(17 * theme.fontScale);
  // width: expo's #root is a flex row, so without it this box was only as wide as its widest line and
  // short notes left a band down the right side.
  return (
    <div data-theme={theme.scheme} style={{ ...vars, width: "100%", minHeight: "100%", background: "var(--sheet)", color: "var(--fg)" } as CSSProperties}>
      <style>{`
        :root { color-scheme: ${theme.scheme}; }
        html, body, #root { margin: 0; background: var(--sheet); -webkit-text-size-adjust: 100%; }
        .cm-editor { font-size: ${fontSize}px; }
        .cm-editor.cm-focused { outline: none; }
        .nx-reading { font-family: var(--font-note); font-size: ${fontSize}px; line-height: 1.7; padding: 12px 20px 40vh; max-width: 46rem; margin: 0 auto; overflow-wrap: anywhere; }
        .nx-reading img { max-width: 100%; height: auto; }
        .nx-hidden { display: none; }
      `}</style>
      <div ref={host} className={mode.reader ? "nx-hidden" : undefined} />
      {mode.reader ? (
        text.trim() ? (
          <article ref={reading} className="reading nx-reading" onClick={onReadingClick} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="nx-reading" style={{ color: "var(--faint)" }}>
            This note is empty. Switch to editing to start writing.
          </p>
        )
      ) : null}
    </div>
  );
}

function decodeSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The web renderer, or the source as plain text when a note cannot be formatted. */
function safeRender(md: string, exists: (t: string) => boolean, lookup: AttachmentLookup): string {
  try {
    return renderMarkdown(md, exists, lookup);
  } catch {
    const esc = md.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    return `<p class="render-error">This note couldn’t be formatted, so it shows as plain text.</p><pre class="render-plain">${esc}</pre>`;
  }
}
