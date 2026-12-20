"use client";

import { Excalidraw, serializeAsJSON } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useCallback, useRef, useSyncExternalStore } from "react";
import type { ComponentProps } from "react";

type Props = ComponentProps<typeof Excalidraw>;

const subscribeTheme = (notify: () => void) => {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  media.addEventListener("change", notify);
  return () => { observer.disconnect(); media.removeEventListener("change", notify); };
};
const darkTheme = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && window.matchMedia("(prefers-color-scheme: dark)").matches);

/** The drawing lives beside JSON Canvas cards in the same file's extension data. */
export default function DrawingEditor({ initial, onSave }: { initial: unknown; onSave: (drawing: unknown) => boolean }) {
  const saved = useRef("");
  const dark = useSyncExternalStore(subscribeTheme, darkTheme, () => false);
  const data = initial && typeof initial === "object" && Array.isArray((initial as { elements?: unknown }).elements)
    ? initial as Props["initialData"]
    : null;
  const hadDrawing = useRef(!!data);
  const change = useCallback<NonNullable<Props["onChange"]>>((elements, appState, files) => {
    if (!hadDrawing.current && elements.every((element) => element.isDeleted)) return;
    // Persist only scene data. Selection, pointer position and viewport do not dirty the file.
    const json = serializeAsJSON(elements, { viewBackgroundColor: appState.viewBackgroundColor }, files, "local");
    if (saved.current === json) return;
    if (onSave(JSON.parse(json))) {
      saved.current = json;
      hadDrawing.current = true;
    }
  }, [onSave]);
  return (
    <div className="min-h-0 flex-1" aria-label="Drawing editor">
      <Excalidraw initialData={data} onChange={change} theme={dark ? "dark" : "light"} autoFocus validateEmbeddable={false} UIOptions={{ canvasActions: { toggleTheme: false } }} />
    </div>
  );
}
