import { useLocalSearchParams } from "expo-router";
import { PropertiesEditor } from "@/components/properties-editor";
import { ErrorState, LoadingState } from "@/components/states";
import { useNote } from "@/data/hooks";
import { openNotes } from "@/data/open-notes";

/** The note's frontmatter as editable properties (DESIGN.md, Properties; the web properties panel). */
export default function PropertiesSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const note = useNote(id);
  if (note.isPending) return <LoadingState />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;
  // The open editor's text, unsaved typing included, is the one to edit.
  return <PropertiesEditor noteId={id} initial={openNotes.get(id)?.text ?? note.data.content} />;
}
