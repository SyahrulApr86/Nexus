import { relativeDate } from "@/lib/dates";

describe("relativeDate", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  it("says just now under a minute", () => {
    expect(relativeDate("2026-12-07T11:59:30Z", now)).toBe("just now");
  });
  it("uses minutes, hours and days", () => {
    expect(relativeDate("2026-12-07T11:55:00Z", now)).toBe("5 min. ago");
    expect(relativeDate("2026-12-07T09:00:00Z", now)).toBe("3 hr. ago");
    expect(relativeDate("2026-12-05T12:00:00Z", now)).toBe("2 days ago");
  });
  it("falls back to a date after a week", () => {
    expect(relativeDate("2026-11-14T12:00:00Z", now)).toMatch(/Nov 14/);
  });
  it("returns an empty string for a missing date", () => {
    expect(relativeDate("", now)).toBe("");
  });
});
