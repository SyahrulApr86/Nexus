/**
 * The contract between the native note screen and the CodeMirror editor running in a DOM
 * component (note-editor.dom.tsx). Everything here crosses the WebView bridge, so it is plain
 * serializable data. New editor features extend these types rather than adding side channels;
 * see apps/mobile/README.md, "Editor bridge".
 *
 * The editor itself is the web app's: live preview, query blocks, image embeds, typewriter scroll
 * and collaboration come from @nexus/editor. What a WebView cannot do on its own goes through the
 * native side: requests that need the session cookie (query results, attachment bytes, the
 * collaboration socket), opening links, and the save state.
 */
import type { Palette } from "@/theme/tokens";

/** Toolbar and shortcut commands the native side sends with ref.exec(). */
export type EditorCommand =
  | { type: "wrap"; before: string; after: string }
  | { type: "linePrefix"; prefix: string }
  | { type: "insert"; text: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "indent" }
  | { type: "outdent" }
  | { type: "focus" }
  | { type: "blur" }
  /** Brings a 0-based line to the top of the view with the cursor at its start (the outline). */
  | { type: "scrollToLine"; line: number }
  /**
   * A link to the heading or block at the cursor (`[[name#Heading]]`, `[[name#^id]]`, a block id
   * added when the block has none), handed back through onCopyLink: the web's "Copy block link".
   */
  | { type: "copyBlockLink"; name: string };

/** Colours and type the editor draws with: the native palette (theme/tokens.ts), mapped to the web app's CSS variables. */
export type EditorTheme = {
  scheme: "dark" | "light";
  palette: Palette;
  /** Font scale from the OS text size setting, so the note follows Dynamic Type / font size. */
  fontScale: number;
};

/** How the note is shown; the screen keeps it, the editor follows. */
export type EditorMode = {
  /** Live preview (markdown rendered off the caret's lines, as on the web) or plain source. */
  livePreview: boolean;
  /** Reading view: the rendered note, no editing. */
  reader: boolean;
  /** Typewriter scrolling: the caret's line stays in the middle while typing. */
  typewriter: boolean;
};

/** An attachment the editor can resolve `![[photo.png]]` to (the vault's attachment list). */
export type EditorAttachment = { path: string; mime: string; sha256?: string };

/** Live collaboration for this note, when the server has the collab service. */
export type EditorCollab = {
  /** The service's ws:/wss: base URL (the note id is appended). */
  url: string;
  /** True when the URL was set on purpose (a missing service is then an outage, not an absence). */
  configured: boolean;
  /** The signed-in user's name, shown to others beside the caret. */
  name: string;
};

/** What the collaboration session reports for the status line. */
export type CollabStatus = { state: "off" | "connecting" | "live"; peers: number; sync: "saved" | "synced" | "syncing" };

/** A command for the native WebSocket that carries the collaboration session (the WebView cannot send the cookie). */
export type SocketCommand =
  | { op: "open"; id: number; url: string; protocols?: string[] }
  | { op: "send"; id: number; data: string /* base64 */ }
  | { op: "close"; id: number; code?: number; reason?: string };

/** What the native WebSocket reports back, through EditorHandle.socketEvent. */
export type SocketEvent =
  | { id: number; type: "open" }
  | { id: number; type: "message"; data: string /* base64 */ }
  | { id: number; type: "error" }
  | { id: number; type: "close"; code: number; reason: string };

/** POST /api/query through the native side: `status` 0 means no connection. */
export type QueryReply = { status: number; data: unknown };

/** The imperative handle the DOM component exposes. */
export type EditorHandle = {
  exec: (command: EditorCommand) => void;
  /** Replaces the whole text (after a merge or "load theirs"), keeping the cursor where it can. */
  setDoc: (text: string) => void;
  /** An event of a socket opened with SocketCommand "open". */
  socketEvent: (event: SocketEvent) => void;
  /** Query results may be stale (a note changed): blocks on screen check again. */
  refreshQueries: () => void;
};

/** Note names for [[ autocomplete, newest first; capped so the bridge payload stays small. */
export const MAX_LINK_SUGGESTIONS = 2000;

/** Largest attachment sent to the editor as data (images in the note); bigger ones stay as source. */
export const MAX_INLINE_ATTACHMENT_BYTES = 12 * 1024 * 1024;

/** The web app's CSS variables for a native palette (apps/web/src/app/globals.css, the same tokens). */
export function cssVariables(theme: EditorTheme): Record<string, string> {
  const p = theme.palette;
  const dark = theme.scheme === "dark";
  return {
    "--frame": p.frame,
    "--sheet": p.sheet,
    "--canvas": p.sheet,
    "--raised": p.raised,
    "--hover": p.hover,
    "--active": p.active,
    "--sheet-hover": dark ? p.raised : "#f3f5f8",
    "--border": p.hairline,
    "--hairline": p.hairline,
    "--rule": p.rule,
    "--mist": p.mist,
    "--control": p.controlEdge,
    "--fg": p.text,
    "--ink": p.text,
    "--muted": p.slate,
    "--slate": p.slate,
    "--faint": p.fog,
    "--accent": p.accent,
    "--accent-ink": p.accentInk,
    "--accent-line": p.accentLine,
    "--accent-soft": p.accentWash,
    "--on-accent": p.onAccent,
    "--mark": "#fc734d",
    "--mark-ink": p.markInk,
    "--mark-soft": p.markWash,
    "--hl": p.highlight,
    "--focus": p.accentLine,
    "--negative": p.negative,
    "--positive": p.positive,
    "--selection": dark ? "rgb(2 151 222 / 0.32)" : "rgb(2 151 222 / 0.22)",
    "--code-bg": dark ? p.raised : "#f3f5f8",
    "--scrim": p.scrim,
    "--font-ui": '"Hanken Grotesk", system-ui, sans-serif',
    "--font-note": '"Literata", Georgia, serif',
    "--font-code": '"JetBrains Mono", ui-monospace, monospace',
    // Presence colours (collab carets), the web app's slots in this scheme.
    "--collab-1": p.accentInk,
    "--collab-2": dark ? "#3cb6d3" : "#0e7490",
    "--collab-3": dark ? "#3fc07a" : "#247b50",
    "--collab-4": dark ? "#b394f0" : "#7546b8",
    "--collab-5": p.markInk,
    "--collab-6": dark ? "#d9ad3c" : "#946200",
  };
}
