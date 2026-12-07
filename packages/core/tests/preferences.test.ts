import { describe, expect, it } from "vitest";
import {
  DEFAULT_ATTACHMENT_SETTINGS,
  DEFAULT_DAILY_PREFS,
  DEFAULT_TEMPLATE_PREFS,
  PatchPreferencesBody,
  mergePreferences,
  parsePreferences,
} from "../src/preferences";

describe("preferences", () => {
  it("falls back to the defaults for missing or malformed values", () => {
    expect(parsePreferences(null)).toEqual({
      daily: DEFAULT_DAILY_PREFS,
      templates: DEFAULT_TEMPLATE_PREFS,
      attachments: DEFAULT_ATTACHMENT_SETTINGS,
    });
    const p = parsePreferences({
      daily: { folder: 3, format: "DD.MM.YYYY", weekStart: "tuesday" },
      templates: { showProperties: "weird", propertyTypes: { due: "date", bad: "colour" }, propertiesCollapsed: "yes" },
      attachments: { location: "note", linkFormat: "html", folder: " /Assets/ ", show: false },
    });
    expect(p.daily).toEqual({ folder: "Daily", format: "DD.MM.YYYY", weekStart: "locale" });
    expect(p.templates.showProperties).toBe("visible");
    expect(p.templates.propertiesCollapsed).toBe(false);
    expect(p.templates.propertyTypes).toEqual({ due: "date" });
    expect(p.attachments).toEqual({ location: "note", linkFormat: "wiki", folder: "Assets", show: false });
  });

  it("merges a patch key by key and keeps the other sections", () => {
    const stored = { daily: { folder: "Journal", format: "YYYY/MM/DD" }, attachments: { linkFormat: "markdown" } };
    const next = mergePreferences(stored, { daily: { weekStart: "monday" }, templates: { folder: "Tpl", propertyTypes: { a: "list" } } });
    expect(next.daily).toEqual({ folder: "Journal", format: "YYYY/MM/DD", weekStart: "monday" });
    expect(next.templates.folder).toBe("Tpl");
    expect(next.templates.propertyTypes).toEqual({ a: "list" });
    expect(next.attachments.linkFormat).toBe("markdown");
  });

  it("rejects unknown sections", () => {
    expect(PatchPreferencesBody.safeParse({ theme: {} }).success).toBe(false);
    expect(PatchPreferencesBody.safeParse({ daily: { folder: "x" } }).success).toBe(true);
  });
});
