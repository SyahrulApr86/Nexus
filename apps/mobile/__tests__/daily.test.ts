import { dailyPath } from "@/lib/daily";

describe("dailyPath", () => {
  it("uses the web defaults: Daily/YYYY-MM-DD in local time", () => {
    expect(dailyPath(new Date(2026, 11, 7, 23, 59))).toBe("Daily/2026-12-07");
  });
  it("pads month and day", () => {
    expect(dailyPath(new Date(2027, 0, 3))).toBe("Daily/2027-01-03");
  });
});
