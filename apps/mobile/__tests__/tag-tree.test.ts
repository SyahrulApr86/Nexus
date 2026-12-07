import { filterTags, tagLevel } from "@/lib/tag-tree";

const tags = [
  { tag: "project", count: 1 },
  { tag: "project/alpha", count: 2 },
  { tag: "project/beta/x", count: 1 },
  { tag: "urgent", count: 4 },
  { tag: "Area/home", count: 3 },
];

describe("tagLevel", () => {
  it("groups the top level and counts nested tags", () => {
    expect(tagLevel(tags)).toEqual([
      { tag: "Area", name: "Area", count: 0, nested: 1 },
      { tag: "project", name: "project", count: 1, nested: 2 },
      { tag: "urgent", name: "urgent", count: 4, nested: 0 },
    ]);
  });
  it("lists one level under a parent, ignoring case", () => {
    expect(tagLevel(tags, "Project")).toEqual([
      { tag: "project/alpha", name: "alpha", count: 2, nested: 0 },
      { tag: "project/beta", name: "beta", count: 0, nested: 1 },
    ]);
    expect(tagLevel(tags, "project/beta")).toEqual([{ tag: "project/beta/x", name: "x", count: 1, nested: 0 }]);
  });
});

describe("filterTags", () => {
  it("matches anywhere, strips #, and sorts by count", () => {
    expect(filterTags(tags, "#a").map((t) => t.tag)).toEqual(["Area/home", "project/alpha", "project/beta/x"]);
  });
});
