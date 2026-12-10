const mockStore = new Map<string, string>();
jest.mock("@/lib/prefs", () => ({
  prefs: {
    get: (k: string) => mockStore.get(k) ?? null,
    set: (k: string, v: string | null) => (v === null ? mockStore.delete(k) : mockStore.set(k, v)),
  },
}));

import { DEFAULT_SETTINGS } from "@nexus/core/graph";
import { patchGraphSettings, readGraphSettings, resetGraphSettings } from "@/graph/settings";

describe("graph settings per vault on this phone", () => {
  it("starts from the defaults and keeps each vault apart", () => {
    expect(readGraphSettings("v1")).toEqual(DEFAULT_SETTINGS);
    patchGraphSettings("v1", { repel: 300, tags: ["work"] });
    expect(readGraphSettings("v1").repel).toBe(300);
    expect(readGraphSettings("v2").repel).toBe(DEFAULT_SETTINGS.repel);
    expect(JSON.parse(mockStore.get("nexus.graph.v1")!).tags).toEqual(["work"]);
  });

  it("clamps what it is given, like the web", () => {
    patchGraphSettings("v3", { repel: 9999, linkWidth: -1 });
    expect(readGraphSettings("v3").repel).toBe(500);
    expect(readGraphSettings("v3").linkWidth).toBe(0.5);
  });

  it("resets one part and leaves the rest", () => {
    patchGraphSettings("v4", { repel: 300, search: "#x", showOrphans: false });
    resetGraphSettings("v4", "filters");
    const s = readGraphSettings("v4");
    expect(s.search).toBe("");
    expect(s.showOrphans).toBe(true);
    expect(s.repel).toBe(300);
  });
});
