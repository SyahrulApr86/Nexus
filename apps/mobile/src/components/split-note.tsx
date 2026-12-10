import { router } from "expo-router";
import { FileText } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTree } from "@/data/hooks";
import { SPLIT_LIST_WIDTH } from "@/lib/layout";
import { parentOf } from "@/lib/tree";
import { useTheme } from "@/theme/theme";
import { NoteBrowser } from "./note-browser";
import { NoteEditor } from "./note-editor";
import { EmptyState } from "./states";

/**
 * Tablet split view (the web app's sidebar and editor side by side): the folder list on the left,
 * the note on the right. Notes picked in the list replace the open one in place; folders open in
 * the list itself. The list starts at the note's folder and stays where it is browsed to.
 */
export function SplitNote({ id }: { id: string }) {
  const tree = useTree();
  const path = tree.data?.notes.find((n) => n.id === id)?.path ?? "";
  const [folder, setFolder] = useState<string | null>(null);
  return (
    <SplitFrame
      list={
        <NoteBrowser
          folder={folder ?? parentOf(path)}
          pane={{ selectedId: id, onOpenNote: (next) => next !== id && router.setParams({ id: next }), onOpenFolder: setFolder }}
        />
      }
    >
      <NoteEditor id={id} />
    </SplitFrame>
  );
}

/** The notes list on a wide screen, with room on the right where a picked note opens. */
export function SplitPlaceholder({ list }: { list: ReactNode }) {
  return (
    <SplitFrame list={list}>
      <EmptyState icon={FileText} title="No note open" body="Pick a note on the left, or create one with +." />
    </SplitFrame>
  );
}

function SplitFrame({ list, children }: { list: ReactNode; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <View style={[styles.list, { borderRightColor: colors.hairline, backgroundColor: colors.frame }]}>{list}</View>
      <View style={[styles.main, { backgroundColor: colors.sheet }]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  list: { width: SPLIT_LIST_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  main: { flex: 1 },
});
