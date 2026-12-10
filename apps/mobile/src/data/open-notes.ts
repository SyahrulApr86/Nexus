import type { NoteSession } from "./note-session";

/**
 * Notes open in an editor right now, by id. Sheets that change a note's text (properties,
 * templates, attachments, history) go through the open session so the editor shows the change
 * and unsaved typing is never overwritten; with no session they save to the server directly.
 */
const open = new Map<string, NoteSession>();
/** The open editor's "scroll to this line" (the outline sheet), by note id. */
const jumpers = new Map<string, (line: number) => void>();

export const openNotes = {
  register(session: NoteSession) {
    open.set(session.id, session);
    return () => {
      if (open.get(session.id) === session) open.delete(session.id);
    };
  },
  get: (id: string): NoteSession | undefined => open.get(id),
  /** The note's text as the person sees it: the open editor's, typing included, or null when closed. */
  text: (id: string): string | null => open.get(id)?.text ?? null,
  /** Called by the editor screen: how to bring a line of the note into view. */
  onJump(id: string, jump: (line: number) => void) {
    jumpers.set(id, jump);
    return () => {
      if (jumpers.get(id) === jump) jumpers.delete(id);
    };
  },
  /** Scrolls the open editor to a 0-based line. False when the note is not open. */
  jump(id: string, line: number): boolean {
    const j = jumpers.get(id);
    if (!j) return false;
    j(line);
    return true;
  },
};
