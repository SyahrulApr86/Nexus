import { router, useLocalSearchParams } from "expo-router";
import { Folder, FolderRoot } from "lucide-react-native";
import { useMemo } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Icon } from "@/components/icon";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useAttachmentActions } from "@/data/attachments";
import { useTree, useTreeActions } from "@/data/hooks";
import { notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { baseName, joinPath, parentOf } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Params = { kind: "note" | "folder" | "attachment"; id?: string; path: string };

/** Pick a destination folder for a note, folder or attachment (the phone's stand-in for drag and drop). */
export default function MoveSheet() {
  const { kind, id, path } = useLocalSearchParams<Params>();
  const { colors } = useTheme();
  const tree = useTree();
  const actions = useTreeActions();
  const attachments = useAttachmentActions();
  const from = parentOf(path);

  const folders = useMemo(() => {
    if (!tree.data) return [];
    const all = new Set(tree.data.folders);
    for (const n of tree.data.notes) {
      let p = parentOf(n.path);
      while (p) {
        all.add(p);
        p = parentOf(p);
      }
    }
    // A folder cannot move into itself or below itself.
    const allowed = [...all].filter((f) => kind !== "folder" || (f !== path && !f.startsWith(`${path}/`)));
    return ["", ...allowed.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }))];
  }, [tree.data, kind, path]);

  if (tree.isPending) return <LoadingState />;
  if (tree.isError) return <ErrorState message={tree.error.message} onRetry={() => void tree.refetch()} />;

  const move = (dest: string) => {
    if (dest === from) return router.back();
    const to = joinPath(dest, baseName(path));
    const done = { onSuccess: () => (haptic.success(), router.back()), onError: (e: Error) => notify("Couldn’t move it", e.message) };
    if (kind === "attachment") attachments.rename.mutate({ path, to }, done);
    else if (kind === "note" && id) actions.rename.mutate({ id, path: to }, done);
    else actions.mvdir.mutate({ from: path, to }, done);
  };

  return (
    <FlatList
      data={folders}
      keyExtractor={(f) => f || "/"}
      ListHeaderComponent={
        <Text variant="meta" tone="fog" style={styles.caption}>
          Move “{baseName(path)}” to:
        </Text>
      }
      renderItem={({ item }) => {
        const depth = item ? item.split("/").length - 1 : 0;
        const here = item === from;
        return (
          <Pressable
            onPress={() => move(item)}
            disabled={here}
            accessibilityRole="button"
            accessibilityState={{ disabled: here }}
            accessibilityLabel={item ? `Folder ${item}${here ? ", current folder" : ""}` : `Vault root${here ? ", current folder" : ""}`}
            style={({ pressed }) => [styles.row, { paddingLeft: space[4] + depth * space[4], borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent", opacity: here ? 0.5 : 1 }]}
          >
            <Icon icon={item ? Folder : FolderRoot} tone="slate" />
            <View style={styles.flex}>
              <Text variant="bodyMedium" numberOfLines={1}>
                {item ? baseName(item) : "Vault root"}
              </Text>
            </View>
            {here ? (
              <Text variant="meta" tone="fog">
                Current
              </Text>
            ) : null}
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  caption: { paddingHorizontal: space[4], paddingVertical: space[3] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingRight: space[4], borderBottomWidth: StyleSheet.hairlineWidth },
  flex: { flex: 1 },
});
