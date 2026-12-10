import { useLocalSearchParams } from "expo-router";
import { NoteBrowser } from "@/components/note-browser";
import { SplitPlaceholder } from "@/components/split-note";
import { useSplitView } from "@/lib/layout";

export default function FolderScreen() {
  const { path } = useLocalSearchParams<{ path: string }>();
  const split = useSplitView();
  const list = <NoteBrowser folder={path ?? ""} />;
  return split ? <SplitPlaceholder list={list} /> : list;
}
