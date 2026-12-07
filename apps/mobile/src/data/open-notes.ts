import type { NoteSession } from "./note-session";

/**
 * Notes open in an editor right now, by id. Sheets that change a note's text (properties,
 * templates, attachments, history) go through the open session so the editor shows the change
 * and unsaved typing is never overwritten; with no session they save to the server directly.
 */
const open = new Map<string, NoteSession>();

export const openNotes = {
  register(session: NoteSession) {
    open.set(session.id, session);
    return () => {
      if (open.get(session.id) === session) open.delete(session.id);
    };
  },
  get: (id: string): NoteSession | undefined => open.get(id),
};
