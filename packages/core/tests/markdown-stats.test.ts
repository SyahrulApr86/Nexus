import { describe, expect, it } from "vitest";
import { outgoingTargets } from "../src/links";
import { countWords } from "../src/markdown";

describe("countWords", () => {
  it("counts prose words only", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("Hello world, it’s me")).toBe(4);
  });
  it("skips frontmatter, list markers, task boxes and fences", () => {
    const md = "---\ntags: [a, b]\n---\n- [x] buy milk\n1. two\n```js\nconst a\n```";
    expect(countWords(md)).toBe(5);
  });
  it("counts the shown text of links, not their targets", () => {
    expect(countWords("see [docs](https://example.com/a-b) and [[Target Note|alias]]")).toBe(4);
  });
  it("ignores comments", () => {
    expect(countWords("one <!-- two three --> four %%five%%")).toBe(2);
  });
});

describe("outgoingTargets", () => {
  it("lists each target once, in order, without self links", () => {
    expect(outgoingTargets("[[B]] then [[a|x]] and [[b#h]] [[#Top]] ![[A]] [[C]]")).toEqual(["B", "a", "C"]);
  });
});
