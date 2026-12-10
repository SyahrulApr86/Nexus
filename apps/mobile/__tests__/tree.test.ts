import { folderEntries, parentOf, joinPath, baseName } from "@/lib/tree";

const tree = {
  folders: ["Daily", "Projects", "Projects/Nexus", "Empty"],
  notes: [
    { id: "1", path: "Inbox", name: "Inbox", updatedAt: "2026-12-01T00:00:00Z" },
    { id: "2", path: "Daily/2026-12-07", name: "2026-12-07", updatedAt: "2026-12-07T00:00:00Z" },
    { id: "3", path: "Projects/Nexus/Mobile", name: "Mobile", updatedAt: "2026-12-05T00:00:00Z" },
    { id: "4", path: "Projects/Roadmap", name: "Roadmap", updatedAt: "2026-12-02T00:00:00Z" },
    { id: "5", path: "apple", name: "apple", updatedAt: "2026-12-02T00:00:00Z" },
  ],
};

describe("folderEntries", () => {
  it("lists the root: folders first, then notes, each sorted by name ignoring case", () => {
    const e = folderEntries(tree, "");
    expect(e.map((x) => (x.kind === "folder" ? `d:${x.path}` : x.kind === "note" ? `n:${x.note.id}` : `a:${x.path}`))).toEqual([
      "d:Daily",
      "d:Empty",
      "d:Projects",
      "n:5",
      "n:1",
    ]);
  });

  it("follows the explorer's sort order", () => {
    const ids = (sort: Parameters<typeof folderEntries>[2]) => folderEntries(tree, "", sort).map((x) => (x.kind === "folder" ? `d:${x.path}` : x.kind === "note" ? `n:${x.note.id}` : `a:${x.path}`));
    expect(ids("name-desc")).toEqual(["d:Projects", "d:Empty", "d:Daily", "n:1", "n:5"]);
    // Folders keep name order; notes by modified time (Inbox 12-01, apple 12-02).
    expect(ids("modified-desc")).toEqual(["d:Daily", "d:Empty", "d:Projects", "n:5", "n:1"]);
    expect(ids("modified-asc")).toEqual(["d:Daily", "d:Empty", "d:Projects", "n:1", "n:5"]);
  });

  it("lists attachments with the notes when they are shown", () => {
    const atts = [
      { path: "banana.pdf", mime: "application/pdf", size: 10, createdAt: "2026-12-09T00:00:00Z" },
      { path: "Media/song.mp3", mime: "audio/mpeg", size: 20 },
      { path: "Projects/plan.png", mime: "image/png", size: 30 },
    ];
    const ids = folderEntries(tree, "", "name-asc", atts).map((x) => (x.kind === "folder" ? `d:${x.path}` : x.kind === "note" ? `n:${x.note.id}` : `a:${x.path}`));
    // "Media" exists only through the attachment inside it; banana sorts between apple and Inbox.
    expect(ids).toEqual(["d:Daily", "d:Empty", "d:Media", "d:Projects", "n:5", "a:banana.pdf", "n:1"]);
    const nested = folderEntries(tree, "Projects", "name-asc", atts);
    expect(nested.find((x) => x.kind === "attachment")).toMatchObject({ name: "plan.png", mime: "image/png", size: 30 });
    // Newest first: the PDF (12-09) before apple (12-02) and Inbox (12-01).
    expect(folderEntries(tree, "", "modified-desc", atts).filter((x) => x.kind !== "folder").map((x) => (x.kind === "note" ? x.note.id : x.path))).toEqual(["banana.pdf", "5", "1"]);
  });

  it("counts notes inside each folder, nested included", () => {
    const e = folderEntries(tree, "");
    const projects = e.find((x) => x.kind === "folder" && x.path === "Projects");
    expect(projects).toMatchObject({ kind: "folder", noteCount: 2 });
  });

  it("lists a nested folder", () => {
    const e = folderEntries(tree, "Projects");
    expect(e.map((x) => (x.kind === "note" ? x.note.name : x.name))).toEqual(["Nexus", "Roadmap"]);
  });

  it("includes folders that only exist implicitly through a note path", () => {
    const e = folderEntries({ folders: [], notes: [{ id: "9", path: "A/B/C", name: "C", updatedAt: "" }] }, "");
    expect(e).toEqual([{ kind: "folder", path: "A", name: "A", noteCount: 1 }]);
  });
});

describe("path helpers", () => {
  it("parentOf", () => {
    expect(parentOf("a/b/c")).toBe("a/b");
    expect(parentOf("a")).toBe("");
  });
  it("joinPath skips an empty folder", () => {
    expect(joinPath("", "Note")).toBe("Note");
    expect(joinPath("a/b", "Note")).toBe("a/b/Note");
  });
  it("baseName", () => {
    expect(baseName("a/b/Note")).toBe("Note");
  });
});
