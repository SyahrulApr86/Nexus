import { propertyRows } from "@/lib/properties";

describe("propertyRows", () => {
  it("turns frontmatter into display rows: lists, tags, URLs, dates and booleans", () => {
    expect(
      propertyRows({ tags: ["a", "b/c"], url: "https://x.dev/p", done: true, n: 3, when: "2026-12-07", empty: null, list: ["x", 1] }),
    ).toEqual([
      { key: "tags", kind: "tags", values: ["a", "b/c"] },
      { key: "url", kind: "url", values: ["https://x.dev/p"] },
      { key: "done", kind: "text", values: ["Yes"] },
      { key: "n", kind: "text", values: ["3"] },
      { key: "when", kind: "text", values: ["2026-12-07"] },
      { key: "empty", kind: "text", values: [] },
      { key: "list", kind: "list", values: ["x", "1"] },
    ]);
  });
  it("returns nothing without frontmatter", () => {
    expect(propertyRows(null)).toEqual([]);
  });
});
