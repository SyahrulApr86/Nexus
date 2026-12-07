import { snippetSegments } from "@/lib/snippet";

describe("snippetSegments", () => {
  it("splits << >> markers into marked segments", () => {
    expect(snippetSegments("a <<b>> c <<d>>")).toEqual([
      { text: "a ", mark: false },
      { text: "b", mark: true },
      { text: " c ", mark: false },
      { text: "d", mark: true },
    ]);
  });
  it("treats an unclosed marker as plain text", () => {
    expect(snippetSegments("x <<y")).toEqual([{ text: "x <<y", mark: false }]);
  });
  it("returns nothing for an empty snippet", () => {
    expect(snippetSegments("")).toEqual([]);
  });
});
