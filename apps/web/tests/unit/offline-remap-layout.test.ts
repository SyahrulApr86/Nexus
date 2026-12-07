import { describe, expect, it } from "vitest";
import { remapLayout } from "@/components/workspace/offline/outbox";

const T = "local-1";

describe("remapLayout", () => {
  it("points tab histories at the new id and leaves other views alone", () => {
    const layout = {
      groups: [{ key: "g", active: 0, tabs: [{ key: "t", index: 1, history: [{ type: "graph" }, { type: "note", id: T, mode: "edit" }] }] }],
      focus: 0,
    };
    const next = remapLayout(layout, T, "real");
    expect(next.groups[0].tabs[0].history).toEqual([{ type: "graph" }, { type: "note", id: "real", mode: "edit" }]);
    expect(remapLayout(layout, "other", "x")).toBe(layout);
  });
});
