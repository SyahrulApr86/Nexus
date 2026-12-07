import { useLocalSearchParams } from "expo-router";
import { HistorySheet } from "@/components/history-sheet";

export default function HistoryScreen() {
  const { id, name = "" } = useLocalSearchParams<{ id: string; name?: string }>();
  return <HistorySheet noteId={id} noteName={name} />;
}
