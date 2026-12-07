import { ApiError } from "@/api/client";
import { saveWithMerge } from "@/data/save";

const conflict = (content: string, updatedAt: string) =>
  new ApiError("changed", 409, { error: "conflict", note: { id: "n", content, updatedAt } });

describe("saveWithMerge", () => {
  it("saves straight through when nothing changed elsewhere", async () => {
    const save = jest.fn().mockResolvedValue({ id: "n", updatedAt: "t2" });
    const r = await saveWithMerge(save, "n", "a\nb!", { content: "a\nb", updatedAt: "t1" });
    expect(r).toEqual({ status: "saved", content: "a\nb!", updatedAt: "t2" });
    expect(save).toHaveBeenCalledWith("n", "a\nb!", "t1");
  });

  it("merges edits on different lines and saves the result against the server's version", async () => {
    const save = jest
      .fn()
      .mockRejectedValueOnce(conflict("A\nb\nc", "t3"))
      .mockResolvedValueOnce({ id: "n", updatedAt: "t4" });
    const r = await saveWithMerge(save, "n", "a\nb\nC", { content: "a\nb\nc", updatedAt: "t1" });
    expect(r).toEqual({ status: "merged", content: "A\nb\nC", updatedAt: "t4" });
    expect(save).toHaveBeenLastCalledWith("n", "A\nb\nC", "t3");
  });

  it("returns a conflict when both sides changed the same line", async () => {
    const save = jest.fn().mockRejectedValueOnce(conflict("x", "t3"));
    const r = await saveWithMerge(save, "n", "y", { content: "a", updatedAt: "t1" });
    expect(r).toEqual({ status: "conflict", theirs: { content: "x", updatedAt: "t3" } });
  });

  it("rethrows anything that is not a 409", async () => {
    const save = jest.fn().mockRejectedValueOnce(new ApiError("offline", 0));
    await expect(saveWithMerge(save, "n", "y", { content: "a", updatedAt: "t1" })).rejects.toMatchObject({ status: 0 });
  });
});
