import { useLocalSearchParams } from "expo-router";
import { NoteBrowser } from "@/components/note-browser";

export default function FolderScreen() {
  const { path } = useLocalSearchParams<{ path: string }>();
  return <NoteBrowser folder={path ?? ""} />;
}
