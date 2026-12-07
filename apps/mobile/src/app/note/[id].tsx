import { isCanvasPath } from "@nexus/core/canvas";
import { Redirect, useLocalSearchParams } from "expo-router";
import { NoteEditor } from "@/components/note-editor";
import { useTree } from "@/data/hooks";

export default function NoteScreen() {
  const { id, text } = useLocalSearchParams<{ id: string; text?: string }>();
  // visual track: a .canvas note opens on the canvas, wherever the link to it came from (`text=1` opens its JSON instead).
  const tree = useTree();
  const path = tree.data?.notes.find((n) => n.id === id)?.path;
  if (path && isCanvasPath(path) && !text) return <Redirect href={{ pathname: "/canvas/[id]", params: { id } }} />;
  return <NoteEditor id={id} />;
}
