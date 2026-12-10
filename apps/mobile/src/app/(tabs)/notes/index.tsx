import { NoteBrowser } from "@/components/note-browser";
import { SplitPlaceholder } from "@/components/split-note";
import { useSplitView } from "@/lib/layout";

export default function NotesRoot() {
  const split = useSplitView();
  return split ? <SplitPlaceholder list={<NoteBrowser folder="" />} /> : <NoteBrowser folder="" />;
}
