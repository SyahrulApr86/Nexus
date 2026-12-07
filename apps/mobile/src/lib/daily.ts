import { dailyPath as corePath } from "@nexus/core/daily";
import { DEFAULT_DAILY_PREFS, type DailyPrefs, type TemplatePrefs } from "@nexus/core/preferences";
import { DEFAULT_DATE_FORMAT, findByPath, renderTemplate } from "@nexus/core/templates";
import type { NoteListItem } from "@/api/types";

/**
 * Daily notes with the same folder, name format and template as the web app (shared through
 * GET /api/preferences and @nexus/core). Pure helpers plus the open-or-create flow.
 */
export const DAILY_FOLDER = DEFAULT_DAILY_PREFS.folder;

/** The note path for a day, without ".md". */
export function dailyPath(d: Date = new Date(), daily: Pick<DailyPrefs, "folder" | "format"> = DEFAULT_DAILY_PREFS): string {
  return corePath(d, { folder: daily.folder, format: daily.format.trim() || DEFAULT_DATE_FORMAT });
}

export type DailyDeps = {
  resolve: (path: string) => Promise<{ id: string | null; created?: boolean }>;
  read: (id: string) => Promise<string>;
  save: (id: string, content: string) => Promise<unknown>;
};

export type DailyResult = { id: string; created: boolean; problem?: string };

/**
 * Opens the day's note, creating it when it does not exist. A new note is filled from the daily
 * note template, with {{date}} as the note's own day (and {{time}} the clock only for today), as
 * on the web. The note always opens: a template that cannot be read or saved only adds a problem.
 */
export async function openDaily(
  deps: DailyDeps,
  opts: { day: Date; daily: DailyPrefs; templates: TemplatePrefs; notes: NoteListItem[]; now?: Date },
): Promise<DailyResult> {
  const path = dailyPath(opts.day, opts.daily);
  const res = await deps.resolve(path);
  if (!res.id) throw new Error("Couldn’t open the daily note.");
  const out: DailyResult = { id: res.id, created: !!res.created };
  if (!res.created) return out;
  const tpl = opts.templates.dailyTemplate.trim() ? findByPath(opts.notes, opts.templates.dailyTemplate) : undefined;
  if (!tpl) return out;
  const now = opts.now ?? new Date();
  const at = opts.day.toDateString() === now.toDateString() ? now : opts.day;
  try {
    const source = await deps.read(tpl.id);
    const text = renderTemplate(source, {
      title: path.slice(path.lastIndexOf("/") + 1),
      now: at,
      dateFormat: opts.templates.dateFormat,
      timeFormat: opts.templates.timeFormat,
    });
    if (text) await deps.save(res.id, text);
  } catch {
    return { ...out, problem: "Couldn’t apply the daily note template." };
  }
  return out;
}
