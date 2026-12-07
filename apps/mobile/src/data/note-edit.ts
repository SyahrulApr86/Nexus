import { useCallback } from "react";
import { useNoteCache } from "./hooks";
import { openNotes } from "./open-notes";
import { useData } from "./provider";

/**
 * Changes a note's text from outside its editor. An open note takes the change through its
 * session (the editor shows it, autosave sends it, typing is never lost; live, the shared document
 * carries it). A closed note is read and saved through the repository with the same
 * merge-on-conflict rules, so offline the change waits in the outbox ("queued"). Returns the new text.
 */
export function useNoteEdit() {
  const { repo } = useData();
  const cache = useNoteCache();
  return useCallback(
    async (id: string, change: (text: string) => string): Promise<string> => {
      const session = openNotes.get(id);
      if (session) {
        const next = change(session.text);
        session.edit(next);
        return next;
      }
      const note = await repo.note(id);
      const next = change(note.content);
      if (next === note.content) return next;
      const r = await repo.save(id, next, { content: note.content, updatedAt: note.updatedAt });
      if (r.status === "conflict") throw new Error("This note changed somewhere else. Open it and try again.");
      // Queued: the device copy has the text; the server version (updatedAt) moves once it is sent.
      cache.update(id, r.status === "queued" ? { content: r.content } : { content: r.content, updatedAt: r.updatedAt });
      return r.content;
    },
    [repo, cache],
  );
}
