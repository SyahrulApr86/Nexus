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

describe("offline (local-first repository)", () => {
  it("shows a queued save as saved on the device and keeps the server base", async () => {
    const { s, deps } = setup(async (_id, content, base) => ({ status: "queued", content, updatedAt: base.updatedAt }));
    s.change("a\nb\nc!");
    await s.saveNow();
    expect(s.state).toBe("queued");
    s.change("a\nb\nc!!");
    await s.saveNow();
    // Both saves were written against the server version the note was opened at.
    expect(deps.save.mock.calls.map((c) => c[2].updatedAt)).toEqual(["t1", "t1"]);
    expect(deps.onSaved).not.toHaveBeenCalled();
  });

  it("settles to saved when the server's version arrives with the same text", async () => {
    const { s, deps } = setup(async (_id, content, base) => ({ status: "queued", content, updatedAt: base.updatedAt }));
    s.change("x");
    await s.saveNow();
    s.remote({ content: "x", updatedAt: "t5" });
    expect(s.state).toBe("saved");
    expect(deps.onSaved).toHaveBeenLastCalledWith({ content: "x", updatedAt: "t5" });
    expect(deps.setDoc).not.toHaveBeenCalled();
    // The next save is based on the server version the outbox produced.
    deps.save.mockImplementation(async (_id, content) => ({ status: "saved", content, updatedAt: "t6" }));
    s.change("xy");
    await s.saveNow();
    expect(deps.save).toHaveBeenLastCalledWith("n", "xy", { content: "x", updatedAt: "t5" });
  });

  it("asks about a conflict the outbox held, with the user's text in the editor", async () => {
    const { s, deps } = setup(async (_id, content) => ({ status: "saved", content, updatedAt: "t9" }));
    s.restoreConflict("mine", { content: "theirs", updatedAt: "t4" });
    expect(deps.setDoc).toHaveBeenCalledWith("mine");
    expect(s.state).toBe("conflict");
    const resolve = deps.onConflict.mock.calls[0][1];
    resolve({ keep: "mine" });
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.save).toHaveBeenLastCalledWith("n", "mine", { content: "theirs", updatedAt: "t4" });
    expect(s.state).toBe("saved");
  });
});
