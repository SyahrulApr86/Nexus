import { onlineManager } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { NoteDetail } from "@/api/types";
import { haptic } from "@/lib/haptics";
import { clearConflict, setConflict } from "./conflicts";
import { useNoteCache } from "./hooks";
import { NoteSession, type SaveState } from "./note-session";
import { openNotes } from "./open-notes";
import { useData } from "./provider";

export type { SaveState };

/**
 * React glue for NoteSession: one session per open note, fed by the query data (live events
 * refetch it), saved when the app goes to the background, the screen closes, or the network
 * comes back.
 */
export function useNoteSession(note: NoteDetail, setDoc: (text: string) => void, onMerged: () => void) {
  const { repo, offline } = useData();
  const cache = useNoteCache();
  const [state, setState] = useState<SaveState>("saved");
  const [session] = useState(() => {
    const created: NoteSession = new NoteSession(note.id, note, {
        save: (id, content, base) => repo.save(id, content, base),
        fetchNote: async (id) => {
          const fresh = await repo.note(id);
          return { content: fresh.content, updatedAt: fresh.updatedAt };
        },
        setDoc,
        onState: setState,
        onMerged,
        onSaved: (b) => cache.update(note.id, { content: b.content, updatedAt: b.updatedAt }),
        onConflict: (theirs, resolve) => {
          haptic.warning();
          setConflict({
            id: note.id,
            name: note.name,
            theirs,
            mine: () => created.text,
            resolve: (choice) => {
              clearConflict(note.id);
              void offline?.sync.clearConflict(note.id);
              resolve(choice);
            },
          });
        },
    });
    return created;
  });

  // Keep the callbacks current without recreating the session (it holds unsaved text).
  useEffect(() => {
    session.update({
      save: (id, content, base) => repo.save(id, content, base),
      fetchNote: async (id) => {
        const fresh = await repo.note(id);
        return { content: fresh.content, updatedAt: fresh.updatedAt };
      },
      setDoc,
      onMerged,
    });
  }, [session, repo, setDoc, onMerged]);

  useEffect(() => session.remote(note), [session, note]);

  useEffect(() => openNotes.register(session), [session]);
  // An edit from this device that the outbox could not merge while syncing: ask now, on open,
  // or as soon as the replay holds it while the note is open.
  useEffect(() => {
    if (!offline) return;
    const show = () => {
      const held = offline.sync.heldConflict(note.id);
      if (held) session.restoreConflict(held.mine, held.theirs);
    };
    void offline.sync.ready.then(show);
    return offline.session.onConflict((id) => {
      if (id === offline.sync.resolveId(note.id)) show();
    });
  }, [offline, session, note.id]);

  useEffect(() => {
    const app = AppState.addEventListener("change", (s) => {
      if (s !== "active") void session.saveNow();
    });
    const net = onlineManager.subscribe((online) => {
      if (online) void session.saveNow();
    });
    return () => {
      app.remove();
      net();
      void session.dispose();
      clearConflict(session.id);
    };
  }, [session]);

  return { state, session };
}
