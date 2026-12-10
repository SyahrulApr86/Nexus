/**
 * The web app's app-level shortcuts (apps/web workspace.tsx) for a hardware keyboard on a tablet or
 * phone. The editor WebView sees the keys first; it maps them here and hands the action to the
 * native side, which navigates. Editor-level keys (bold, lists, undo, find…) come from the shared
 * web editor and are not listed. Web-only actions (tabs, sidebars) have no phone equivalent.
 */
export type HotkeyAction =
  | "switcher"
  | "commands"
  | "new-note"
  | "toggle-reader"
  | "graph"
  | "today"
  | "save"
  | "settings"
  | "search"
  | "focus"
  | "back";

export type KeyLike = {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
};

/** Shortcuts the hotkey sheet in Settings lists, in the web's notation (Mod = Ctrl or Cmd). */
export const HOTKEYS: readonly { keys: string; action: HotkeyAction; label: string }[] = [
  { keys: "Mod+O", action: "switcher", label: "Open quick switcher" },
  { keys: "Mod+P", action: "commands", label: "Open command palette" },
  { keys: "Mod+N / Alt+N", action: "new-note", label: "Create new note" },
  { keys: "Mod+E", action: "toggle-reader", label: "Toggle reading and editing view" },
  { keys: "Mod+G", action: "graph", label: "Open graph view" },
  { keys: "Mod+Shift+D", action: "today", label: "Open today’s daily note" },
  { keys: "Mod+S", action: "save", label: "Save now" },
  { keys: "Mod+,", action: "settings", label: "Open settings" },
  { keys: "Mod+Shift+F", action: "search", label: "Search in all notes" },
  { keys: "Mod+Shift+Enter", action: "focus", label: "Toggle focus mode" },
  { keys: "Alt+W / Mod+Alt+←", action: "back", label: "Close the note (go back)" },
];

/** The app action for a key press in the editor, or null to leave the key to the editor. */
export function hotkeyAction(e: KeyLike): HotkeyAction | null {
  if (e.isComposing) return null;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && e.altKey && e.key === "ArrowLeft") return "back";
  if (e.altKey && !mod) {
    // Alt+letter types a special character on macOS layouts: the physical key decides.
    const ak = /^[a-z]$/i.test(e.key) ? k : e.code?.startsWith("Key") ? e.code.slice(3).toLowerCase() : "";
    if (ak === "n") return "new-note";
    if (ak === "w") return "back";
    return null;
  }
  if (!mod || e.altKey) return null;
  if (e.shiftKey) {
    if (k === "f") return "search";
    if (k === "d") return "today";
    if (e.key === "Enter") return "focus";
    return null;
  }
  switch (k) {
    case "o":
      return "switcher";
    case "p":
      return "commands";
    case "n":
      return "new-note";
    case "e":
      return "toggle-reader";
    case "g":
      return "graph";
    case "s":
      return "save";
    case ",":
      return "settings";
    // Mod+D stays with the editor (select next match), as on the web inside the editor.
    default:
      return null;
  }
}
