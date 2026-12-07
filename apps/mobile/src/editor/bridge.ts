/**
 * The contract between the native note screen and the CodeMirror editor running in a DOM
 * component (note-editor.dom.tsx). Everything here crosses the WebView bridge, so it is plain
 * serializable data. New editor features (live preview, embeds, query blocks, collab cursors)
 * extend these types rather than adding side channels; see apps/mobile/README.md, "Editor bridge".
 */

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
  | { type: "blur" };

/** Colours and type the editor draws with, from the native theme (theme/tokens.ts). */
export type EditorTheme = {
  scheme: "dark" | "light";
  background: string;
  text: string;
  slate: string;
  fog: string;
  accentInk: string;
  accent: string;
  markInk: string;
  highlight: string;
  hairline: string;
  raised: string;
  active: string;
  /** Font scale from the OS text size setting, so the note follows Dynamic Type / font size. */
  fontScale: number;
};

/** The imperative handle the DOM component exposes. */
export type EditorHandle = {
  exec: (command: EditorCommand) => void;
  /** Replaces the whole text (after a merge or "load theirs"), keeping the cursor where it can. */
  setDoc: (text: string) => void;
};

/** Note names for [[ autocomplete, newest first; capped so the bridge payload stays small. */
export const MAX_LINK_SUGGESTIONS = 2000;
