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

describe("live collaboration", () => {
  function live(save: SessionDeps["save"], fetchNote: (id: string) => Promise<{ content: string; updatedAt: string }>) {
    const deps = {
      save: jest.fn(save),
      setDoc: jest.fn(),
      onState: jest.fn(),
      onMerged: jest.fn(),
      onConflict: jest.fn(),
      onSaved: jest.fn(),
      fetchNote: jest.fn(fetchNote),
    };
    const s = new NoteSession("n", { content: "a\nb\nc", updatedAt: "t1" }, deps);
    return { s, deps };
  }

  it("hands the server and local text to the session and stops saving over REST while live", async () => {
    const { s, deps } = live(async (_id, content) => ({ status: "saved", content, updatedAt: "t2" }), async () => ({ content: "", updatedAt: "" }));
    s.change("a\nb\nC");
    const entered = await s.enterLive();
    expect(entered).toEqual({ server: "a\nb\nc", local: "a\nb\nC" });
    expect(s.isLive).toBe(true);
    s.change("a\nb\nCC");
    await jest.advanceTimersByTimeAsync(AUTOSAVE_MS * 3);
    expect(deps.save).not.toHaveBeenCalled();
    expect(s.state).toBe("live");
  });

  it("does not go live while a conflict waits for the user", async () => {
    const { s } = live(async () => ({ status: "conflict", theirs: { content: "x", updatedAt: "t3" } }), async () => ({ content: "", updatedAt: "" }));
    s.change("y");
    await s.saveNow();
    expect(await s.enterLive()).toBeNull();
    expect(s.isLive).toBe(false);
  });

  it("after a graceful leave, waits until the server holds the text and takes it as the base", async () => {
    let calls = 0;
    const { s, deps } = live(
      async (_id, content, base) => ({ status: "saved", content, updatedAt: `${base.updatedAt}+` }),
      async () => (++calls < 3 ? { content: "old", updatedAt: "t1" } : { content: "live text", updatedAt: "t9" }),
    );
    await s.enterLive();
    s.change("live text");
    s.leaveLive("live text", "graceful");
    expect(s.isLive).toBe(false);
    // An edit right after leaving waits for the base instead of saving against a stale one.
    s.change("live text!");
    await jest.advanceTimersByTimeAsync(1500 * 3);
    await jest.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(deps.fetchNote).toHaveBeenCalledTimes(3);
    expect(deps.save).toHaveBeenCalledWith("n", "live text!", { content: "live text", updatedAt: "t9" });
  });

  it("after a dropped socket, merges edits that reached only the server with this device's text", async () => {
    const { s, deps } = live(
      async (_id, content) => ({ status: "saved", content, updatedAt: "t5" }),
      async () => ({ content: "a\nb\nc\nserver", updatedAt: "t4" }),
    );
    await s.enterLive();
    s.change("mine\na\nb\nc");
    s.leaveLive("mine\na\nb\nc", "dropped", "a\nb\nc");
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.setDoc).toHaveBeenCalledWith("mine\na\nb\nc\nserver");
    await jest.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(deps.save).toHaveBeenCalledWith("n", "mine\na\nb\nc\nserver", { content: "a\nb\nc\nserver", updatedAt: "t4" });
  });

  it("after a dropped socket with overlapping edits, saves against the old base so the conflict flow takes over", async () => {
    const { s, deps } = live(
      async () => ({ status: "conflict", theirs: { content: "X", updatedAt: "t4" } }),
      async () => ({ content: "X", updatedAt: "t4" }),
    );
    await s.enterLive();
    s.change("Y");
    s.leaveLive("Y", "dropped", "a\nb\nc");
    await jest.advanceTimersByTimeAsync(AUTOSAVE_MS + 10);
    expect(deps.save).toHaveBeenCalledWith("n", "Y", { content: "a\nb\nc", updatedAt: "t1" });
    expect(s.state).toBe("conflict");
  });

  it("after the session ended, saves at once so the signed-out flow shows", async () => {
    const { s, deps } = live(async () => {
      throw new ApiError("Your session ended. Sign in again.", 401);
    }, async () => ({ content: "", updatedAt: "" }));
    await s.enterLive();
    s.change("z");
    s.leaveLive("z", "signed-out");
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.save).toHaveBeenCalledTimes(1);
    expect(s.state).toBe("signed-out");
  });
});

describe("offline (local-first repository)", () => {
  it("does not go live while edits wait in the outbox", async () => {
    const { s } = setup(async (_id, content, base) => ({ status: "queued", content, updatedAt: base.updatedAt }));
    s.change("a\nb\nc!");
    await s.saveNow();
    expect(await s.enterLive()).toBeNull();
    expect(s.isLive).toBe(false);
  });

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

describe("outside edits (properties, templates, attachments) offline and live", () => {
  it("queues an outside edit offline: shown at once, kept on the device, base unchanged", async () => {
    const { s, deps } = setup(async (_id, content, base) => ({ status: "queued", content, updatedAt: base.updatedAt }));
    s.edit("a\nb\nc\n![[photo.png]]");
    expect(deps.setDoc).toHaveBeenCalledWith("a\nb\nc\n![[photo.png]]");
    await jest.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(deps.save).toHaveBeenCalledWith("n", "a\nb\nc\n![[photo.png]]", { content: "a\nb\nc", updatedAt: "t1" });
    expect(s.state).toBe("queued");
    expect(s.baseUpdatedAt).toBe("t1");
    expect(s.text).toBe("a\nb\nc\n![[photo.png]]");
  });

  it("settles a queued outside edit when the server reports the same text", async () => {
    const { s, deps } = setup(async (_id, content, base) => ({ status: "queued", content, updatedAt: base.updatedAt }));
    s.edit("a\nb\nc\nmore");
    await s.saveNow();
    s.remote({ content: "a\nb\nc\nmore", updatedAt: "t2" });
    expect(s.state).toBe("saved");
    expect(s.baseUpdatedAt).toBe("t2");
    expect(deps.onSaved).toHaveBeenCalledWith({ content: "a\nb\nc\nmore", updatedAt: "t2" });
  });

  it("sends a live outside edit through the editor into the shared document, never over REST", async () => {
    const { s, deps } = setup(async (_id, content) => ({ status: "saved", content, updatedAt: "t2" }));
    await s.enterLive();
    expect(s.isLive).toBe(true);
    s.edit("---\nstatus: done\n---\na\nb\nc");
    expect(deps.setDoc).toHaveBeenCalledWith("---\nstatus: done\n---\na\nb\nc");
    expect(s.text).toBe("---\nstatus: done\n---\na\nb\nc");
    await jest.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
    expect(deps.save).not.toHaveBeenCalled();
    expect(s.state).toBe("live");
  });
});
