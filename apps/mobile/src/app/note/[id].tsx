import { isCanvasPath } from "@nexus/core/canvas";
import { Redirect, useLocalSearchParams } from "expo-router";
import { NoteEditor } from "@/components/note-editor";
import { SplitNote } from "@/components/split-note";
import { useTree } from "@/data/hooks";
import { useSplitView } from "@/lib/layout";

export default function NoteScreen() {
  const { id, text } = useLocalSearchParams<{ id: string; text?: string }>();
  const split = useSplitView();
  // visual track: a .canvas note opens on the canvas, wherever the link to it came from (`text=1` opens its JSON instead).
  const tree = useTree();
  const path = tree.data?.notes.find((n) => n.id === id)?.path;
  if (path && isCanvasPath(path) && !text) return <Redirect href={{ pathname: "/canvas/[id]", params: { id } }} />;
  // Wide screens: the folder list beside the note.
  return split ? <SplitNote id={id} /> : <NoteEditor id={id} />;
}
