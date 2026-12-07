import { snippetSegments } from "@/lib/snippet";

const S = "\u0002";
const E = "\u0003";

describe("snippetSegments", () => {
  it("splits the server's U+0002/U+0003 match markers into marked segments", () => {
    expect(snippetSegments(`a ${S}b${E} c ${S}d${E}`)).toEqual([
      { text: "a ", mark: false },
      { text: "b", mark: true },
      { text: " c ", mark: false },
      { text: "d", mark: true },
    ]);
  });
  it("still reads << >> from a server that predates the control-character markers", () => {
    expect(snippetSegments("x <<y>> z")).toEqual([
      { text: "x ", mark: false },
      { text: "y", mark: true },
      { text: " z", mark: false },
    ]);
  });
  it("treats an unclosed marker as plain text", () => {
    expect(snippetSegments(`x ${S}y`)).toEqual([{ text: "x y", mark: false }]);
  });
  it("returns nothing for an empty snippet", () => {
    expect(snippetSegments("")).toEqual([]);
  });
});
