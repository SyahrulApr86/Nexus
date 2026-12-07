import { useSyncExternalStore } from "react";
import { prefs } from "@/lib/prefs";

/**
 * How notes open, remembered on this device: live preview (as on the web) or plain markdown
 * source, focus mode (no header or status line) and typewriter scrolling. The web app keeps the
 * same choices in its focus preferences (apps/web/src/components/workspace/focus).
 */
export type EditorPrefs = { livePreview: boolean; focus: boolean; typewriter: boolean };

export const DEFAULT_EDITOR_PREFS: EditorPrefs = { livePreview: true, focus: false, typewriter: false };
const KEY = "nexus.editor-prefs";

export function parseEditorPrefs(raw: string | null): EditorPrefs {
  if (!raw) return DEFAULT_EDITOR_PREFS;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof EditorPrefs, unknown>>;
    const pick = (k: keyof EditorPrefs) => (typeof v[k] === "boolean" ? (v[k] as boolean) : DEFAULT_EDITOR_PREFS[k]);
    return { livePreview: pick("livePreview"), focus: pick("focus"), typewriter: pick("typewriter") };
  } catch {
    return DEFAULT_EDITOR_PREFS;
  }
}

let current: EditorPrefs | null = null;
const listeners = new Set<() => void>();

export function readEditorPrefs(): EditorPrefs {
  current ??= parseEditorPrefs(prefs.get(KEY));
  return current;
}

export function setEditorPrefs(patch: Partial<EditorPrefs>) {
  current = { ...readEditorPrefs(), ...patch };
  prefs.set(KEY, JSON.stringify(current));
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useEditorPrefs(): EditorPrefs {
  return useSyncExternalStore(subscribe, readEditorPrefs, readEditorPrefs);
}
