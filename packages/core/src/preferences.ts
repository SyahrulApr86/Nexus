/**
 * Per-user preferences that follow the person across devices: daily notes, templates and
 * properties, and attachments (including the link format). The server stores one JSON document
 * per user (GET/PATCH /api/preferences); the web app and the mobile app parse it with the same
 * functions, so an unknown or malformed value always falls back to the default instead of
 * breaking either app.
 *
 * Device-only choices (theme, layout, focus mode) are not here: they stay on each device.
 */

import { z } from "zod";
import { DEFAULT_DATE_FORMAT, DEFAULT_TEMPLATE_FOLDER, DEFAULT_TIME_FORMAT } from "./templates";
import type { WeekStart } from "./daily";
import { PROP_TYPES, type PropType } from "./markdown";

type Loose<T> = Partial<Record<keyof T, unknown>>;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/* ---------- Daily notes ---------- */

export type DailyPrefs = {
  /** Folder for daily notes; "" puts them at the vault root. */
  folder: string;
  /** Moment-style name format; "" means the default. */
  format: string;
  weekStart: WeekStart;
};

export const WEEK_STARTS: readonly WeekStart[] = ["locale", "sunday", "monday", "saturday"];
export const DEFAULT_DAILY_PREFS: DailyPrefs = { folder: "Daily", format: DEFAULT_DATE_FORMAT, weekStart: "locale" };

export function parseDailyPrefsValue(raw: unknown): DailyPrefs {
  const d = DEFAULT_DAILY_PREFS;
  if (!isRecord(raw)) return d;
  const r = raw as Loose<DailyPrefs>;
  return {
    folder: typeof r.folder === "string" ? r.folder : d.folder,
    format: typeof r.format === "string" ? r.format : d.format,
    weekStart: WEEK_STARTS.includes(r.weekStart as WeekStart) ? (r.weekStart as WeekStart) : d.weekStart,
  };
}

/* ---------- Templates and properties ---------- */

export type ShowProperties = "visible" | "hidden" | "source";

export type TemplatePrefs = {
  /** Folder whose notes are templates. */
  folder: string;
  /** Path of the template for new daily notes; "" for none. */
  dailyTemplate: string;
  dateFormat: string;
  timeFormat: string;
  /** How frontmatter shows in a note: as a properties form, not at all, or as YAML source. */
  showProperties: ShowProperties;
  /** The properties block is folded. */
  propertiesCollapsed: boolean;
  /** Types the person picked per key, like Obsidian's types.json. */
  propertyTypes: Record<string, PropType>;
};

export const DEFAULT_TEMPLATE_PREFS: TemplatePrefs = {
  folder: DEFAULT_TEMPLATE_FOLDER,
  dailyTemplate: "",
  dateFormat: DEFAULT_DATE_FORMAT,
  timeFormat: DEFAULT_TIME_FORMAT,
  showProperties: "visible",
  propertiesCollapsed: false,
  propertyTypes: {},
};

export function parseTemplatePrefsValue(raw: unknown): TemplatePrefs {
  const d = DEFAULT_TEMPLATE_PREFS;
  if (!isRecord(raw)) return { ...d, propertyTypes: {} };
  const r = raw as Loose<TemplatePrefs>;
  const str = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);
  const types: Record<string, PropType> = {};
  if (isRecord(r.propertyTypes)) {
    for (const [k, v] of Object.entries(r.propertyTypes)) if (PROP_TYPES.includes(v as PropType)) types[k] = v as PropType;
  }
  return {
    folder: str(r.folder, d.folder),
    dailyTemplate: str(r.dailyTemplate, d.dailyTemplate),
    dateFormat: str(r.dateFormat, d.dateFormat),
    timeFormat: str(r.timeFormat, d.timeFormat),
    showProperties: r.showProperties === "hidden" || r.showProperties === "source" ? r.showProperties : "visible",
    propertiesCollapsed: r.propertiesCollapsed === true,
    propertyTypes: types,
  };
}

/* ---------- Attachments ---------- */

/** Where a pasted or dropped file goes, like Obsidian's "Default location for new attachments". */
export type AttachmentLocation = "root" | "note" | "folder";
/** How a new embed is written: Obsidian's wikilink or a standard Markdown image/link. */
export type LinkFormat = "wiki" | "markdown";

export type AttachmentSettings = {
  location: AttachmentLocation;
  /** The form of the embed inserted for a new attachment (paste, drop, upload, import). */
  linkFormat: LinkFormat;
  /** The named folder, used when `location` is "folder". */
  folder: string;
  /** List attachments in the file explorer next to the notes. */
  show: boolean;
};

export const DEFAULT_ATTACHMENT_SETTINGS: AttachmentSettings = { location: "folder", linkFormat: "wiki", folder: "Attachments", show: true };

/** Trims a folder setting to a clean vault-relative path ("/Assets/ " → "Assets"). */
export function cleanFolder(folder: string): string {
  return folder
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p && p !== "." && p !== "..")
    .join("/");
}

export function parseAttachmentSettings(raw: unknown): AttachmentSettings {
  const d = DEFAULT_ATTACHMENT_SETTINGS;
  if (!isRecord(raw)) return d;
  const r = raw as Loose<AttachmentSettings>;
  const location = r.location === "root" || r.location === "note" || r.location === "folder" ? r.location : d.location;
  const folder = typeof r.folder === "string" ? cleanFolder(r.folder) : d.folder;
  const linkFormat = r.linkFormat === "wiki" || r.linkFormat === "markdown" ? r.linkFormat : d.linkFormat;
  return { location, linkFormat, folder: folder || d.folder, show: typeof r.show === "boolean" ? r.show : d.show };
}

/* ---------- The synced document ---------- */

export type SyncedPreferences = {
  daily: DailyPrefs;
  templates: TemplatePrefs;
  attachments: AttachmentSettings;
};

export type PreferenceSection = keyof SyncedPreferences;
export const PREFERENCE_SECTIONS: readonly PreferenceSection[] = ["daily", "templates", "attachments"];

export function parsePreferences(raw: unknown): SyncedPreferences {
  const r = isRecord(raw) ? raw : {};
  return {
    daily: parseDailyPrefsValue(r.daily),
    templates: parseTemplatePrefsValue(r.templates),
    attachments: parseAttachmentSettings(r.attachments),
  };
}

/** GET /api/preferences. `updatedAt` is null until the user's preferences were first saved. */
export type PreferencesResponse = { preferences: SyncedPreferences; updatedAt: string | null };

/**
 * PATCH /api/preferences: each section is a partial object merged over the stored one, key by
 * key (propertyTypes is replaced as a whole). Values are cleaned by the parse functions above.
 */
export const PatchPreferencesBody = z
  .object({
    daily: z.record(z.string(), z.unknown()).optional(),
    templates: z.record(z.string(), z.unknown()).optional(),
    attachments: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type PatchPreferencesBody = z.infer<typeof PatchPreferencesBody>;

/** Merge a patch into stored preferences and clean the result. Pure: the server and tests share it. */
export function mergePreferences(stored: unknown, patch: PatchPreferencesBody): SyncedPreferences {
  const base = parsePreferences(stored);
  return parsePreferences({
    daily: { ...base.daily, ...patch.daily },
    templates: { ...base.templates, ...patch.templates },
    attachments: { ...base.attachments, ...patch.attachments },
  });
}
