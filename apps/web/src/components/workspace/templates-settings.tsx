"use client";

/**
 * Preferences for templates and properties. They follow the user across devices and the mobile
 * app (prefs/synced-store.ts). A tiny external store, so the settings dialog, the note view and the
 * workspace actions read the same values without going through the workspace state.
 */

import { useSyncExternalStore } from "react";
import { DEFAULT_TEMPLATE_PREFS, parseTemplatePrefsValue, type ShowProperties, type TemplatePrefs } from "@nexus/core/preferences";
import { createSyncedStore, useSyncedStore } from "./prefs/synced-store";

export type { ShowProperties, TemplatePrefs };
export { DEFAULT_TEMPLATE_PREFS };

export const templatePrefsStore = createSyncedStore<TemplatePrefs>({
  section: "templates",
  key: "nexus-templates",
  parse: parseTemplatePrefsValue,
  defaults: DEFAULT_TEMPLATE_PREFS,
});

/** The current preferences, outside React (workspace actions). */
export const readTemplatePrefs = (): TemplatePrefs => templatePrefsStore.read();

export const setTemplatePrefs = (patch: Partial<TemplatePrefs> | ((p: TemplatePrefs) => Partial<TemplatePrefs>)) =>
  templatePrefsStore.set(patch);

export const useTemplatePrefs = (): TemplatePrefs => useSyncedStore(templatePrefsStore);

/* ------------------------------------------------------------------ */
/* One-shot requests: open the template picker, add a property         */
/* ------------------------------------------------------------------ */

type Requests = { picker: boolean; addProperty: { id: string; seq: number } | null };
let requests: Requests = { picker: false, addProperty: null };
const requestListeners = new Set<() => void>();
const setRequests = (r: Partial<Requests>) => {
  requests = { ...requests, ...r };
  requestListeners.forEach((fn) => fn());
};
const subscribeRequests = (fn: () => void) => {
  requestListeners.add(fn);
  return () => requestListeners.delete(fn);
};
const SERVER_REQUESTS: Requests = { picker: false, addProperty: null };

export function useRequests(): Requests {
  return useSyncExternalStore(subscribeRequests, () => requests, () => SERVER_REQUESTS);
}

export const openTemplatePicker = () => setRequests({ picker: true });
export const closeTemplatePicker = () => setRequests({ picker: false });

let addSeq = 0;
/** Ask the note's properties block to start a new property row. */
export const requestAddProperty = (id: string) => setRequests({ addProperty: { id, seq: ++addSeq } });
export const clearAddProperty = () => setRequests({ addProperty: null });
