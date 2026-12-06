import { describe, expect, it } from "vitest";
import { merge3 } from "@/components/workspace/conflict/merge";

const base = ["# 2026-12-06", "", "## Tasks", "- [ ] write", "- [ ] read", "", "## Notes", "first", ""].join("\n");

describe("merge3 (save conflicts)", () => {
  it("returns the other side when one side is unchanged, and either when both are equal", () => {
    expect(merge3(base, base, "x")).toBe("x");
    expect(merge3(base, "x", base)).toBe("x");
    expect(merge3(base, "x", "x")).toBe("x");
  });

  it("combines edits on different lines", () => {
    const mine = base.replace("- [ ] write", "- [x] write");
    const theirs = base.replace("first", "first\nsecond from the agent");
    expect(merge3(base, mine, theirs)).toBe(base.replace("- [ ] write", "- [x] write").replace("first", "first\nsecond from the agent"));
  });

  it("merges an agent appending under the line I am typing on", () => {
    const mine = base.replace("first", "first, typed here");
    const theirs = `${base}- appended by the agent\n`;
    expect(merge3(base, mine, theirs)).toBe(`${mine}- appended by the agent\n`);
  });

  it("takes the same change made on both sides once", () => {
    const both = base.replace("read", "read a book");
    expect(merge3(base, both, both.replace("first", "first!"))).toBe(both.replace("first", "first!"));
    expect(merge3(base, both, both)).toBe(both);
  });

  it("refuses a line both sides changed differently", () => {
    expect(merge3(base, base.replace("first", "mine"), base.replace("first", "theirs"))).toBeNull();
  });

  it("refuses two different insertions at the same spot", () => {
    expect(merge3("a\nb", "a\nmine\nb", "a\ntheirs\nb")).toBeNull();
  });

  it("refuses a delete against an edit of the same line, and merges deletes elsewhere", () => {
    expect(merge3(base, base.replace("- [ ] read\n", ""), base.replace("- [ ] read", "- [x] read"))).toBeNull();
    const mine = base.replace("- [ ] read\n", "");
    const theirs = base.replace("first", "first edited");
    expect(merge3(base, mine, theirs)).toBe(mine.replace("first", "first edited"));
  });

  it("keeps CRLF line endings and the trailing newline", () => {
    const b = "one\r\ntwo\r\nthree\r\n";
    const merged = merge3(b, "ONE\r\ntwo\r\nthree\r\n", "one\r\ntwo\r\nTHREE\r\n");
    expect(merged).toBe("ONE\r\ntwo\r\nTHREE\r\n");
    expect(merge3("a\nb", "a\nb\n", "A\nb")).toBe("A\nb\n");
  });
});
