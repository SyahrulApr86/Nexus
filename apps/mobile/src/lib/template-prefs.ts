import type { PropType } from "@nexus/core/markdown";
import { DEFAULT_DATE_FORMAT, DEFAULT_TEMPLATE_FOLDER, DEFAULT_TIME_FORMAT } from "@nexus/core/templates";
import { prefs } from "./prefs";

/**
 * Template and property preferences, the same shape and storage key as the web app's
 * (apps/web/src/components/workspace/templates-settings.tsx), kept on the phone. A settings screen
 * edits them through setTemplatePrefs.
 */
export type TemplatePrefs = {
  /** Folder whose notes are templates. */
  folder: string;
  /** Path of the template for new daily notes; "" for none. */
  dailyTemplate: string;
  dateFormat: string;
  timeFormat: string;
  /** Types the person picked per key, like Obsidian's types.json. */
  propertyTypes: Record<string, PropType>;
};

const KEY = "nexus-templates";
export const DEFAULT_TEMPLATE_PREFS: TemplatePrefs = {
  folder: DEFAULT_TEMPLATE_FOLDER,
  dailyTemplate: "",
  dateFormat: DEFAULT_DATE_FORMAT,
  timeFormat: DEFAULT_TIME_FORMAT,
  propertyTypes: {},
};

const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);

export function readTemplatePrefs(): TemplatePrefs {
  try {
    const saved = JSON.parse(prefs.get(KEY) ?? "{}") as Partial<Record<keyof TemplatePrefs, unknown>>;
    const d = DEFAULT_TEMPLATE_PREFS;
    return {
      folder: str(saved.folder, d.folder),
      dailyTemplate: str(saved.dailyTemplate, d.dailyTemplate),
      dateFormat: str(saved.dateFormat, d.dateFormat) || d.dateFormat,
      timeFormat: str(saved.timeFormat, d.timeFormat) || d.timeFormat,
      propertyTypes: saved.propertyTypes && typeof saved.propertyTypes === "object" ? { ...(saved.propertyTypes as Record<string, PropType>) } : {},
    };
  } catch {
    return DEFAULT_TEMPLATE_PREFS;
  }
}

export function setTemplatePrefs(patch: Partial<TemplatePrefs>) {
  prefs.set(KEY, JSON.stringify({ ...readTemplatePrefs(), ...patch }));
}
