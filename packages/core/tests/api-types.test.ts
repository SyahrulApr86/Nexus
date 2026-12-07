import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { LIMITS, NoteContent, PatchNoteBody, VaultName, pathProblem, utf8Length } from "../src/api-types";

describe("utf8Length", () => {
  it("matches Buffer.byteLength for ASCII, multi-byte, astral and lone surrogates", () => {
    for (const s of ["", "abc", "café", "日本語", "😀 ok", "a\ud800b", "\udc00", "x\ud83dy"])
      expect(utf8Length(s)).toBe(Buffer.byteLength(s, "utf8"));
  });
});

describe("request schemas", () => {
  it("refuses NUL and oversized notes", () => {
    expect(NoteContent.safeParse("a\u0000b").success).toBe(false);
    expect(NoteContent.safeParse("é".repeat(LIMITS.noteBytes / 2 + 1)).success).toBe(false);
    expect(NoteContent.safeParse("hello").success).toBe(true);
  });

  it("needs content or path in a patch", () => {
    expect(PatchNoteBody.safeParse({}).success).toBe(false);
    expect(PatchNoteBody.safeParse({ path: "a" }).success).toBe(true);
  });

  it("trims vault names and refuses slashes", () => {
    expect(VaultName.parse("  Work ")).toBe("Work");
    expect(VaultName.safeParse("a/b").success).toBe(false);
  });

  it("explains a bad path", () => {
    expect(pathProblem("a/../b")).toBe("Invalid path");
    expect(pathProblem("ok/path")).toBeNull();
  });
});
