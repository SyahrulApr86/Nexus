import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NOTES_BATCH_MAX, NotesBatchBody } from "@nexus/core/api-types";
import { createNote, getNote, getNotesBatch, updateContent } from "@/lib/notes";
import { describeDb, useVaults } from "./fixtures";

describeDb("getNotesBatch", () => {
  const v = useVaults();

  it("returns the requested notes with content, frontmatter and versions, ordered by path", async () => {
    const b = await createNote(v.a, "B", "---\ntags: [x]\n---\nbody b");
    const a = await createNote(v.a, "Folder/A", "body a");
    const saved = await updateContent(v.a, a.id, "body a2");
    const notes = await getNotesBatch(v.a, [b.id, a.id]);
    expect(notes.map((n) => n.path)).toEqual(["B", "Folder/A"]);
    expect(notes[1]).toMatchObject({ id: a.id, vaultId: v.a, name: "A", content: "body a2" });
    expect(notes[1].updatedAt.getTime()).toBe(new Date(saved.updatedAt).getTime());
    expect(notes[0].frontmatter).toEqual({ tags: ["x"] });
    // The SyncNote fields carry the same values as GET /api/notes/:id.
    const one = await getNote(v.a, b.id);
    expect(Object.keys(notes[0]).sort()).toEqual(["content", "createdAt", "frontmatter", "id", "name", "path", "updatedAt", "vaultId"]);
    for (const k of Object.keys(notes[0]) as (keyof (typeof notes)[0])[]) expect(notes[0][k]).toEqual(one[k]);
  });

  it("leaves out ids of another vault and ids that do not exist", async () => {
    const mine = await createNote(v.a, "Mine");
    const other = await createNote(v.b, "Other");
    const notes = await getNotesBatch(v.a, [mine.id, other.id, randomUUID()]);
    expect(notes.map((n) => n.id)).toEqual([mine.id]);
    expect(await getNotesBatch(v.a, [])).toEqual([]);
  });
});

describe("NotesBatchBody", () => {
  it("takes 1 to NOTES_BATCH_MAX uuids", () => {
    const ids = Array.from({ length: NOTES_BATCH_MAX }, () => randomUUID());
    expect(NotesBatchBody.parse({ ids }).ids).toHaveLength(NOTES_BATCH_MAX);
    expect(NotesBatchBody.safeParse({ ids: [...ids, randomUUID()] }).success).toBe(false);
    expect(NotesBatchBody.safeParse({ ids: [] }).success).toBe(false);
    expect(NotesBatchBody.safeParse({ ids: ["not-a-uuid"] }).success).toBe(false);
  });
});
