import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { MessageCircle, Trash2 } from "lucide-react-native";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { aiApi } from "@/api/ai";
import { aiKeys, chatSelection, errorText, useConversations, useSelectedChat } from "@/assistant/use-chat";
import { IconButton } from "@/components/icon-button";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import { confirm, notify } from "@/lib/confirm";
import { relativeDate } from "@/lib/dates";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * The assistant's chats in this vault, newest first (the server lists the most recent ones, as the
 * web's chat picker does): open one, start a new one, or delete one.
 */
export default function AssistantHistory() {
  const { colors } = useTheme();
  const { api, vault } = useData();
  const qc = useQueryClient();
  const convos = useConversations();
  const sel = useSelectedChat();
  const current = sel === undefined ? (convos.data?.[0]?.id ?? null) : sel;

  if (convos.isPending) return <LoadingState label="Loading chats" />;
  if (convos.isError) return <ErrorState message={errorText(convos.error)} onRetry={() => void convos.refetch()} />;

  const pick = (id: string | null) => {
    haptic.tap();
    chatSelection.set(id);
    router.back();
  };
  const remove = async (id: string, title: string) => {
    if (!(await confirm({ title: `Delete “${title}”?`, body: "The chat and its proposals are deleted. Changes already applied stay.", confirm: "Delete chat", danger: true }))) return;
    try {
      await aiApi.deleteConversation(api, id);
      const list = (convos.data ?? []).filter((c) => c.id !== id);
      qc.setQueryData(aiKeys.conversations(vault), list);
      if (id === current) chatSelection.set(list[0]?.id ?? null);
    } catch (e) {
      notify("Couldn’t delete the chat", errorText(e));
    }
  };

  return (
    <FlatList
      style={{ backgroundColor: colors.raised }}
      data={convos.data}
      keyExtractor={(c) => c.id}
      ListHeaderComponent={
        <Pressable onPress={() => pick(null)} accessibilityRole="button" style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule }, pressed && { backgroundColor: colors.active }]}>
          <Text tone="accentInk" variant="bodyMedium">
            New chat
          </Text>
        </Pressable>
      }
      ListEmptyComponent={<EmptyState icon={MessageCircle} title="No chats yet" body="Your conversations with the assistant show here." />}
      renderItem={({ item }) => (
        <View style={[styles.row, styles.item, { borderBottomColor: colors.rule }, item.id === current && { backgroundColor: colors.accentWash }]}>
          <Pressable
            onPress={() => pick(item.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: item.id === current }}
            accessibilityLabel={`${item.title}, ${relativeDate(item.updatedAt)}`}
            style={styles.flex}
          >
            <Text variant="bodyMedium" numberOfLines={1}>
              {item.title}
            </Text>
            <Text variant="meta" tone="fog">
              {relativeDate(item.updatedAt)}
            </Text>
          </Pressable>
          <IconButton label={`Delete ${item.title}`} icon={Trash2} tone="negative" onPress={() => void remove(item.id, item.title)} />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, justifyContent: "center", minHeight: touch.row },
  row: { minHeight: touch.row, paddingHorizontal: space[4], justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  item: { flexDirection: "row", alignItems: "center", gap: space[2], paddingRight: space[2] },
});
