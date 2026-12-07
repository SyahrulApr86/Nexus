import { canvasReducer, initCanvasState, type CanvasAction, type CanvasState } from "@nexus/core/canvas-reducer";
import { parseCanvas, serializeCanvas, type CanvasDoc } from "@nexus/core/canvas";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { NoteDetail } from "@/api/types";
import { useNoteSession } from "@/data/use-note-session";

/**
 * A .canvas note being edited: the web canvas's reducer (document, selection, undo history) on
 * top of the same NoteSession as text notes, so autosave, offline, live merge and the compare sheet
 * all work the same. Every finished change (not each frame of a drag) is serialised and handed to
 * the session; a newer version from elsewhere replaces the document unless a gesture is under way.
 */
export function useCanvas(note: NoteDetail) {
  const [state, rawDispatch] = useReducer(canvasReducer, note.content, (content) => {
    const parsed = parseCanvas(content);
    return initCanvasState(parsed.ok ? parsed.doc : { nodes: [], edges: [] });
  });
  const stateRef = useRef<CanvasState>(state);
  const lastText = useRef(note.content);
  const [remoteBroken, setRemoteBroken] = useState(false);

  // Text from the session (a remote version, a merge, a conflict choice): load it as the document.
  const setDoc = useCallback((text: string) => {
    lastText.current = text;
    const parsed = parseCanvas(text);
    if (!parsed.ok) return setRemoteBroken(true);
    setRemoteBroken(false);
    if (stateRef.current.gesture) return;
    rawDispatch({ type: "load", doc: parsed.doc });
  }, []);
  const onMerged = useCallback(() => undefined, []);
  const { state: saveState, session } = useNoteSession(note, setDoc, onMerged);

  useEffect(() => {
    stateRef.current = state;
    if (state.gesture) return;
    const text = serializeCanvas(state.doc);
    if (text === lastText.current) return;
    // The first render after loading writes the same document back in canonical form: skip it unless the user changed something.
    if (!state.past.length && !state.future.length && sameDoc(text, lastText.current)) return;
    lastText.current = text;
    session.change(text);
  }, [state, session]);

  const dispatch = useCallback((a: CanvasAction) => rawDispatch(a), []);
  return { state, dispatch, saveState, session, remoteBroken };
}

function sameDoc(a: string, b: string) {
  try {
    const pa = parseCanvas(b);
    return pa.ok && serializeCanvas(pa.doc) === a;
  } catch {
    return false;
  }
}

export type { CanvasDoc };
