"use client";

import { Component, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { FileWarning } from "lucide-react";
import { canvasTitle, parseCanvas, serializeCanvas } from "@/lib/canvas";
import { LIMITS } from "@nexus/core/api-types";
import { Editor } from "../editor";
import { sameNoteMeta, shallowEqual, useWorkspaceActions, useWorkspaceSelector, type CachedNote } from "../store";
import { Bar } from "../ui";
import { CanvasBoard } from "./board";

const DrawingEditor = dynamic(async () => {
  // Excalidraw's fonts and lazy chunks are served by Nexus, never from a third party.
  (window as Window & { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/";
  return (await import("./drawing-editor")).default;
}, { ssr: false, loading: () => <p className="p-6 text-muted">Loading drawing tools…</p> });

class DrawingErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <p role="alert" className="p-6 text-negative">The drawing could not be opened. Your canvas file has not been changed; switch to Cards or reload to try again.</p>
      : this.props.children;
  }
}

/** Re-render only when the server text replaced the note (a new rev) or it was renamed, never on our own saves. */
const sameRev = (a: CachedNote | undefined, b: CachedNote | undefined) => a === b || (sameNoteMeta(a, b) && a!.rev === b!.rev);

/**
 * A .canvas note in a tab: the canvas editor, or a read-only explanation with "Open as text" when
 * the file is not valid JSON Canvas. Changes go through the workspace's normal save path.
 */
export function CanvasView({ id, focused, onClose }: { id: string; focused: boolean; onClose: () => void }) {
  const actions = useWorkspaceActions();
  const note = useWorkspaceSelector((s) => s.notes[id], sameRev);
  const w = useWorkspaceSelector(
    (s) => ({ error: s.noteErrors[id], known: s.tree.notes.find((n) => n.id === id)?.name, liveContent: s.liveContent, focusTick: s.focusTick }),
    shallowEqual,
  );
  const [asText, setAsText] = useState(false);
  const [editorMode, setEditorMode] = useState<"cards" | "drawing">("cards");
  const [drawingTooLarge, setDrawingTooLarge] = useState(false);
  const tabsId = useId();
  const host = useRef<HTMLDivElement>(null);
  const ready = !!note;
  const { peekFocusRequest, clearFocusRequest } = actions;

  // An open that asked for focus (new canvas, quick switcher) lands on the canvas itself.
  useEffect(() => {
    if (!ready || !focused || !peekFocusRequest(id)) return;
    const raf = requestAnimationFrame(() => {
      clearFocusRequest(id);
      host.current?.querySelector<HTMLElement>(".canvas-root, .cm-content")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [id, ready, focused, peekFocusRequest, clearFocusRequest, note?.rev, w.focusTick]);

  // The newest local text: a remount (new rev) starts from what the server replaced it with.
  const content = note ? w.liveContent(id) : "";
  // This view re-renders on a new server version (rev), not on our own edits, so this parses rarely.
  const parsed = note && !asText ? parseCanvas(content) : null;

  const { liveContent } = w;
  const saveDrawing = useCallback((drawing: unknown): boolean => {
    const current = parseCanvas(liveContent(id));
    if (!current.ok) return false;
    const next = serializeCanvas({ ...current.doc, rest: { ...current.doc.rest, nexusDrawing: drawing } });
    if (new TextEncoder().encode(next).length > LIMITS.noteBytes) {
      setDrawingTooLarge(true);
      return false;
    }
    setDrawingTooLarge(false);
    actions.onChange(id, next);
    return true;
  }, [actions, id, liveContent]);

  if (w.error && !note) {
    const gone = w.error.status === 404;
    return (
      <div className="mx-auto max-w-[42rem] px-6 py-10 md:px-10">
        <h1 className="sr-only">{w.known ?? "Canvas"}</h1>
        <p className="text-muted">
          {gone ? "This canvas no longer exists. It was deleted or moved, maybe on another device." : w.error.status === 0 ? w.error.message : "Couldn’t load this canvas. Try again in a moment."}
        </p>
        <button type="button" className="mt-3 font-medium text-accent-ink hover:underline" onClick={gone ? onClose : () => actions.loadNote(id)}>
          {gone ? "Close tab" : "Try again"}
        </button>
      </div>
    );
  }

  if (!note)
    return (
      <div className="flex h-full flex-col gap-3 p-6" role="status" aria-busy="true">
        <span className="sr-only">Loading canvas…</span>
        <Bar w="30%" h={14} />
        <Bar w="55%" h={120} />
      </div>
    );

  if (asText)
    return (
      <div ref={host} className="mx-auto w-full max-w-[42rem] px-5 pb-8 pt-4 md:px-10 md:pt-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 truncate text-[16px] font-semibold" translate="no">
            {note.name}
          </h1>
          <button type="button" onClick={() => setAsText(false)} className="rounded-md px-2 py-1 font-medium text-accent-ink hover:bg-hover">
            Open as canvas
          </button>
        </div>
        <Editor
          key={`${note.id}:${note.rev}`}
          label={`${note.name}, canvas file as text`}
          initial={content}
          onChange={(c) => actions.onChange(note.id, c)}
          noteNames={() => []}
          tagNames={() => []}
          exists={() => true}
          onOpenLink={() => {}}
          onOpenTag={() => {}}
        />
      </div>
    );

  if (!parsed?.ok)
    return (
      <div ref={host} className="mx-auto max-w-[42rem] px-6 py-10 md:px-10">
        <h1 className="mb-3 text-[16px] font-semibold" translate="no">
          {note.name}
        </h1>
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-border px-4 py-3">
          <FileWarning aria-hidden="true" className="mt-0.5 size-5 shrink-0 stroke-[1.5] text-negative" />
          <div>
            <p className="font-medium">This canvas can’t be shown</p>
            <p className="mt-1 text-[13px] leading-5 text-muted">{parsed?.error} Nothing was changed. Open it as text to fix it, or restore an earlier version from its history.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAsText(true)}
          className="mt-4 inline-flex h-10 items-center rounded-lg bg-accent px-4 font-medium text-navy hover:brightness-95"
        >
          Open as text
        </button>
      </div>
    );

  return (
    <div ref={host} className="flex h-full min-h-0 flex-col">
      {/* The board is the whole view; its name is in the tab and the breadcrumb. */}
      <h1 className="sr-only" translate="no">
        {canvasTitle(note.name)}
      </h1>
      <div className="flex shrink-0 gap-1 border-b border-border px-3 py-1" role="tablist" aria-label="Canvas editor" onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        if (drawingTooLarge) return;
        event.preventDefault();
        const next = editorMode === "cards" ? "drawing" : "cards";
        setEditorMode(next);
        document.getElementById(`${tabsId}-${next}`)?.focus();
      }}>
        <button id={`${tabsId}-cards`} type="button" role="tab" aria-controls={`${tabsId}-cards-panel`} tabIndex={editorMode === "cards" ? 0 : -1} aria-selected={editorMode === "cards"} disabled={drawingTooLarge} onClick={() => setEditorMode("cards")} className={`rounded px-3 py-1 text-[13px] disabled:opacity-50 ${editorMode === "cards" ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover"}`}>Cards</button>
        <button id={`${tabsId}-drawing`} type="button" role="tab" aria-controls={`${tabsId}-drawing-panel`} tabIndex={editorMode === "drawing" ? 0 : -1} aria-selected={editorMode === "drawing"} onClick={() => setEditorMode("drawing")} className={`rounded px-3 py-1 text-[13px] ${editorMode === "drawing" ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover"}`}>Drawing</button>
      </div>
      {drawingTooLarge && <p role="alert" className="border-b border-border px-4 py-2 text-sm text-negative">This drawing is too large to save. Remove or reduce images before leaving the drawing.</p>}
      <div role="tabpanel" id={`${tabsId}-cards-panel`} aria-labelledby={`${tabsId}-cards`} hidden={editorMode !== "cards"} className={editorMode === "cards" ? "flex min-h-0 flex-1 flex-col" : ""}>
        {editorMode === "cards" && <CanvasBoard key={`${note.id}:${note.rev}`} noteId={note.id} name={note.name} initial={parsed.doc} onSave={(json) => actions.onChange(note.id, json)} />}
      </div>
      <div role="tabpanel" id={`${tabsId}-drawing-panel`} aria-labelledby={`${tabsId}-drawing`} hidden={editorMode !== "drawing"} className={editorMode === "drawing" ? "flex min-h-0 flex-1 flex-col" : ""}>
        {editorMode === "drawing" && <DrawingErrorBoundary key={`${note.id}:${note.rev}`}><DrawingEditor initial={parsed.doc.rest?.nexusDrawing} onSave={saveDrawing} /></DrawingErrorBoundary>}
      </div>
    </div>
  );
}
