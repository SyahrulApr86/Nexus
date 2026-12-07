import { describe, expect, it } from "vitest";
import { appendEmbeds, embedLink, uploadFolder, DEFAULT_ATTACHMENT_SETTINGS } from "../src/attachments";

describe("appendEmbeds", () => {
  it("puts each embed on its own line after the note", () => {
    expect(appendEmbeds("Hello", ["a.png", "Assets/b c.png"])).toBe("Hello\n![[a.png]]\n![[Assets/b c.png]]\n");
  });
  it("does not add a blank line when the note already ends with one", () => {
    expect(appendEmbeds("Hello\n", ["a.png"])).toBe("Hello\n![[a.png]]\n");
  });
  it("makes an empty note the embeds", () => {
    expect(appendEmbeds("", ["a.png"], "markdown")).toBe("![a](a.png)\n");
  });
  it("leaves the note alone with nothing to add", () => {
    expect(appendEmbeds("x", [])).toBe("x");
  });
});

describe("embedLink and uploadFolder", () => {
  it("falls back to markdown for a path a wikilink cannot carry", () => {
    expect(embedLink("a|b.png")).toBe("![](a%7Cb.png)");
  });
  it("uses the note's folder for the note location", () => {
    expect(uploadFolder({ ...DEFAULT_ATTACHMENT_SETTINGS, location: "note" }, "Projects/Plan")).toBe("Projects");
  });
});
