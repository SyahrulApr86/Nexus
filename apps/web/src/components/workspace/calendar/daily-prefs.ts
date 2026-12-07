"use client";

/**
 * Daily note preferences: the folder, the name format and the first day of the week. They follow
 * the user across devices and the mobile app (prefs/synced-store.ts, @nexus/core/preferences).
 * The template path stays with the template preferences (dailyTemplate), so an existing setting
 * keeps working.
 */

import { DEFAULT_DAILY_PREFS, parseDailyPrefsValue, type DailyPrefs } from "@nexus/core/preferences";
import { DEFAULT_DATE_FORMAT } from "@/lib/templates";
import { createSyncedStore, useSyncedStore } from "../prefs/synced-store";
import type { DailyConfig } from "./daily-dates";

export type { DailyPrefs };
export { DEFAULT_DAILY_PREFS };

export const dailyPrefsStore = createSyncedStore<DailyPrefs>({
  section: "daily",
  key: "nexus-daily",
  parse: parseDailyPrefsValue,
  defaults: DEFAULT_DAILY_PREFS,
});

/** Saved values, with anything unknown or of the wrong type replaced by the default. */
export function parseDailyPrefs(raw: string | null): DailyPrefs {
  try {
    return parseDailyPrefsValue(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_DAILY_PREFS;
  }
}

/** The current preferences, outside React (workspace actions). */
export const readDailyPrefs = (): DailyPrefs => dailyPrefsStore.read();

/** The config a daily note path is built from: an empty format falls back to the default. */
export function dailyConfig(p: DailyPrefs = readDailyPrefs()): DailyConfig {
  return { folder: p.folder, format: p.format.trim() || DEFAULT_DATE_FORMAT };
}

export const setDailyPrefs = (patch: Partial<DailyPrefs>) => dailyPrefsStore.set(patch);

export const useDailyPrefs = (): DailyPrefs => useSyncedStore(dailyPrefsStore);
