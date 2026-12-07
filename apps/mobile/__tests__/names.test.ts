import { nameProblem, renamedPath } from "@/lib/names";

describe("nameProblem", () => {
  it("accepts an ordinary name", () => {
    expect(nameProblem("Meeting notes")).toBeNull();
  });
  it("refuses empty names, slashes and dot names", () => {
    expect(nameProblem("  ")).toBe("Enter a name.");
    expect(nameProblem("a/b")).toBe("A name can’t contain / or \\.");
    expect(nameProblem("..")).toBe("That name isn’t allowed.");
  });
});

describe("renamedPath", () => {
  it("keeps the folder and swaps the last segment", () => {
    expect(renamedPath("Projects/Old", "New")).toBe("Projects/New");
    expect(renamedPath("Old", "New")).toBe("New");
  });
});
