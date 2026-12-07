import { ApiError } from "@/api/client";
import { AUTOSAVE_MS, NoteSession, type SessionDeps } from "@/data/note-session";

function setup(save: SessionDeps["save"]) {
  const deps = {
    save: jest.fn(save),
    setDoc: jest.fn(),
    onState: jest.fn(),
    onMerged: jest.fn(),
    onConflict: jest.fn(),
    onSaved: jest.fn(),
  };
  const s = new NoteSession("n", { content: "a\nb\nc", updatedAt: "t1" }, deps);
  return { s, deps };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it("autosaves after a pause, against the version it was based on", async () => {
  const { s, deps } = setup(async (_id, content) => ({ status: "saved", content, updatedAt: "t2" }));
  s.change("a\nb\nC");
  expect(s.state).toBe("unsaved");
  expect(deps.save).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(deps.save).toHaveBeenCalledWith("n", "a\nb\nC", { content: "a\nb\nc", updatedAt: "t1" });
  expect(s.state).toBe("saved");
});

it("puts a merged result into the editor and says so", async () => {
  const { s, deps } = setup(async () => ({ status: "merged", content: "A\nb\nC", updatedAt: "t3" }));
  s.change("a\nb\nC");
  await s.saveNow();
  expect(deps.setDoc).toHaveBeenCalledWith("A\nb\nC");
  expect(deps.onMerged).toHaveBeenCalled();
  expect(s.text).toBe("A\nb\nC");
  expect(s.state).toBe("saved");
});

it("stops autosaving on a conflict until the user chooses, then saves on top of the other version", async () => {
  let first = true;
  const { s, deps } = setup(async (_id, content, base) => {
    if (first) {
      first = false;
      return { status: "conflict", theirs: { content: "x", updatedAt: "t3" } };
    }
    expect(base.updatedAt).toBe("t3");
    return { status: "saved", content, updatedAt: "t4" };
  });
  s.change("y");
  await s.saveNow();
  expect(s.state).toBe("conflict");
  s.change("yy");
  await jest.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
  expect(deps.save).toHaveBeenCalledTimes(1);
  const resolve = deps.onConflict.mock.calls[0][1];
  resolve({ keep: "mine" });
  await jest.advanceTimersByTimeAsync(0);
  expect(deps.save).toHaveBeenLastCalledWith("n", "yy", { content: "x", updatedAt: "t3" });
  expect(s.state).toBe("saved");
});

it("keeps the text and reports offline when the network is down", async () => {
  const { s } = setup(async () => {
    throw new ApiError("offline", 0);
  });
  s.change("new");
  await s.saveNow();
  expect(s.state).toBe("offline");
  expect(s.text).toBe("new");
});

it("follows a remote change at once when nothing is unsaved, and merges it into unsaved typing", () => {
  const { s, deps } = setup(async (_i, c) => ({ status: "saved", content: c, updatedAt: "t9" }));
  s.remote({ content: "a\nb\nc!", updatedAt: "t2" });
  expect(deps.setDoc).toHaveBeenLastCalledWith("a\nb\nc!");
  s.change("A\nb\nc!");
  s.remote({ content: "a\nb\nc!\nd", updatedAt: "t3" });
  expect(deps.setDoc).toHaveBeenLastCalledWith("A\nb\nc!\nd");
  expect(deps.onMerged).toHaveBeenCalled();
});

it("takes a change made outside the editor: shows it, then saves it like typing", async () => {
  const { s, deps } = setup(async (_id, content) => ({ status: "saved", content, updatedAt: "t2" }));
  expect(s.baseUpdatedAt).toBe("t1");
  s.edit("---\ntags: [a]\n---\na\nb\nc");
  expect(deps.setDoc).toHaveBeenCalledWith("---\ntags: [a]\n---\na\nb\nc");
  expect(s.state).toBe("unsaved");
  await jest.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(deps.save).toHaveBeenCalledWith("n", "---\ntags: [a]\n---\na\nb\nc", { content: "a\nb\nc", updatedAt: "t1" });
  expect(s.baseUpdatedAt).toBe("t2");
});

it("ignores an outside change that leaves the text as it is", () => {
  const { s, deps } = setup(async (_id, content) => ({ status: "saved", content, updatedAt: "t2" }));
  s.edit("a\nb\nc");
  expect(deps.setDoc).not.toHaveBeenCalled();
  expect(s.state).toBe("saved");
});
