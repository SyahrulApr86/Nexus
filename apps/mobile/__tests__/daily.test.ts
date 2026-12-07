import { DEFAULT_DAILY_PREFS, DEFAULT_TEMPLATE_PREFS } from "@nexus/core/preferences";
import { dailyPath, openDaily, type DailyDeps } from "@/lib/daily";

describe("dailyPath", () => {
  it("uses the web defaults: Daily/YYYY-MM-DD in local time", () => {
    expect(dailyPath(new Date(2026, 11, 7, 23, 59))).toBe("Daily/2026-12-07");
  });
  it("pads month and day", () => {
    expect(dailyPath(new Date(2027, 0, 3))).toBe("Daily/2027-01-03");
  });
  it("follows the synced folder and format", () => {
    expect(dailyPath(new Date(2026, 11, 7), { folder: "Journal", format: "YYYY/MM/DD dddd" })).toBe("Journal/2026/12/07 Monday");
    expect(dailyPath(new Date(2026, 11, 7), { folder: "", format: "  " })).toBe("2026-12-07");
  });
});

describe("openDaily", () => {
  const notes = [{ id: "tpl", path: "Templates/Day", name: "Day", updatedAt: "" }];
  const deps = (created: boolean, template = "# {{title}}\n{{date:dddd}} {{time}}") => {
    const saved: [string, string][] = [];
    const d: DailyDeps = {
      resolve: async () => ({ id: "n1", created }),
      read: async () => template,
      save: async (id, content) => void saved.push([id, content]),
    };
    return { d, saved };
  };
  const templates = { ...DEFAULT_TEMPLATE_PREFS, dailyTemplate: "Templates/Day.md" };

  it("fills a new note from the template with the note's day", async () => {
    const { d, saved } = deps(true);
    const now = new Date(2026, 11, 7, 9, 5);
    const r = await openDaily(d, { day: now, daily: DEFAULT_DAILY_PREFS, templates, notes, now });
    expect(r).toEqual({ id: "n1", created: true });
    expect(saved).toEqual([["n1", "# 2026-12-07\nMonday 09:05"]]);
  });

  it("uses midnight for another day and leaves existing notes alone", async () => {
    const other = deps(true);
    await openDaily(other.d, { day: new Date(2026, 11, 1), daily: DEFAULT_DAILY_PREFS, templates, notes, now: new Date(2026, 11, 7, 9, 5) });
    expect(other.saved[0][1]).toBe("# 2026-12-01\nTuesday 00:00");

    const existing = deps(false);
    await openDaily(existing.d, { day: new Date(), daily: DEFAULT_DAILY_PREFS, templates, notes });
    expect(existing.saved).toEqual([]);
  });

  it("still opens the note when the template cannot be read", async () => {
    const { d } = deps(true);
    d.read = async () => {
      throw new Error("offline");
    };
    const r = await openDaily(d, { day: new Date(), daily: DEFAULT_DAILY_PREFS, templates, notes });
    expect(r.id).toBe("n1");
    expect(r.problem).toMatch(/template/);
  });
});
