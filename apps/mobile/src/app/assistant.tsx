import { router, Stack, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { FileText, History, KeyRound, MessageCircle, Send, Square, SquarePen, X } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { MAX_MESSAGE, type ChatMessage, type Proposal } from "@/api/ai";
import { chatSelection, errorText, useAiSettings, useChat } from "@/assistant/use-chat";
import { MessageItem } from "@/components/assistant/message";
import { Icon } from "@/components/icon";
import { IconButton } from "@/components/icon-button";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useNote } from "@/data/hooks";
import { useData } from "@/data/provider";
import { notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Item = { key: string; m: ChatMessage; live?: boolean };

/**
 * The assistant, at parity with the web's chat panel: chats about your notes on your own API key
 * (BYOK, set per account in Settings → AI on the web or here), the reply streaming in, the tools it
 * used, and changes it proposes shown as diffs to apply or discard. `note` (param) sends that note
 * along as context, with a chip to leave it out.
 */
export default function AssistantScreen() {
  const params = useLocalSearchParams<{ note?: string }>();
  const settings = useAiSettings();
  const ready = settings.data ? (settings.data.settings?.hasKey && settings.data.settings.model ? "ok" : "nokey") : null;

  const header = (
    <Stack.Screen
      options={{
        title: "Assistant",
        headerRight:
          ready === "ok"
            ? () => (
                <View style={styles.headerActions}>
                  <IconButton label="Chats" icon={History} onPress={() => router.push("/assistant-history")} />
                  <NewChatButton />
                </View>
              )
            : undefined,
      }}
    />
  );

  if (settings.isPending) return (<>{header}<LoadingState label="Loading the assistant" /></>);
  if (settings.isError) return (<>{header}<ErrorState message={errorText(settings.error)} onRetry={() => void settings.refetch()} /></>);
  if (ready === "nokey")
    return (
      <>
        {header}
        <EmptyState
          icon={KeyRound}
          title="Bring your own key"
          body="The assistant runs on your own API key (Anthropic, OpenAI, Command Code or any compatible provider). Add it and pick a model in Settings → AI, here or on the web; it is kept for your account."
          action={{ label: "Open Settings", onPress: () => router.navigate("/settings") }}
        />
      </>
    );
  return (
    <>
      {header}
      <Chat noteId={params.note || null} />
    </>
  );
}

function NewChatButton() {
  // The chat below follows the shared selection: none selected is a new chat.
  return <IconButton label="New chat" icon={SquarePen} onPress={() => chatSelection.set(null)} />;
}

function Chat({ noteId }: { noteId: string | null }) {
  const { colors } = useTheme();
  const { repo } = useData();
  const [excluded, setExcluded] = useState(false);
  const context = noteId && !excluded ? noteId : null;
  const note = useNote(noteId ?? undefined);
  const chat = useChat(context);
  const [input, setInput] = useState("");
  const list = useRef<FlatList<Item>>(null);
  const stick = useRef(true);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = chat.messages.map((m) => ({ key: m.id, m }));
    if (chat.pendingUser) out.push({ key: "pending", m: { id: "pending", role: "user", content: chat.pendingUser, tools: [], error: null, createdAt: "", proposals: [] } });
    if (chat.live)
      out.push({
        key: "live",
        live: true,
        m: { id: "live", role: "assistant", content: chat.live.text, tools: chat.live.tools, error: chat.live.error, createdAt: "", proposals: chat.live.proposals },
      });
    return out;
  }, [chat.messages, chat.pendingUser, chat.live]);

  const send = async () => {
    const text = input;
    if (!text.trim()) return;
    haptic.tap();
    setInput("");
    stick.current = true;
    const ok = await chat.send(text);
    if (!ok) setInput(text);
  };

  const onLink = useCallback(
    async (target: string) => {
      try {
        const found = await repo.resolve(target);
        if (found?.id) router.push({ pathname: "/note/[id]", params: { id: found.id } });
        else notify(`No note named “${target}”`);
      } catch (e) {
        notify("Couldn’t open the link", errorText(e));
      }
    },
    [repo],
  );
  const onUrl = useCallback((url: string) => void WebBrowser.openBrowserAsync(url), []);
  const apply = useCallback(
    async (p: Proposal) => {
      try {
        await chat.apply(p);
        haptic.success();
      } catch (e) {
        haptic.warning();
        notify("Not applied", errorText(e));
      }
    },
    [chat],
  );
  const discard = useCallback(
    async (p: Proposal) => {
      try {
        await chat.discard(p);
      } catch (e) {
        notify("Couldn’t discard", errorText(e));
      }
    },
    [chat],
  );
  const open = useCallback((p: Proposal) => p.noteId && router.push({ pathname: "/note/[id]", params: { id: p.noteId } }), []);

  // The view starts below the stack header, which the keyboard offset must count (both platforms).
  const headerHeight = useHeaderHeight();
  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.root, { backgroundColor: colors.sheet }]} keyboardVerticalOffset={headerHeight}>
      <FlatList
        ref={list}
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={styles.thread}
        accessibilityLabel="Conversation"
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          stick.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 60;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={() => stick.current && list.current?.scrollToEnd({ animated: false })}
        ListHeaderComponent={chat.loadError ? <Text tone="negative">{chat.loadError}</Text> : undefined}
        ListEmptyComponent={
          !chat.loadError ? (
            <View style={styles.empty}>
              <Icon icon={MessageCircle} size={28} tone="fog" />
              <Text tone="slate" style={styles.center}>
                Ask about your notes: “Summarise what I wrote about the roadmap”, “Find notes tagged #meeting from last week”, or “Draft a
                note for tomorrow’s standup”. Changes are proposed first; you apply them.
              </Text>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <MessageItem
            m={item.m}
            notices={item.live ? chat.live?.notices : undefined}
            streaming={item.live && chat.busy}
            onLink={onLink}
            onUrl={onUrl}
            onApply={apply}
            onDiscard={discard}
            onOpen={open}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
      />
      <SafeAreaView edges={["bottom"]} style={[styles.composer, { borderTopColor: colors.hairline, backgroundColor: colors.raised }]}>
        {noteId && !excluded && note.data ? (
          <View style={[styles.chip, { borderColor: colors.hairline }]}>
            <Icon icon={FileText} size={14} tone="slate" />
            <Text variant="meta" tone="slate" numberOfLines={1} style={styles.flexShrink}>
              {note.data.name}
            </Text>
            <Pressable onPress={() => setExcluded(true)} accessibilityRole="button" accessibilityLabel={`Don’t include ${note.data.name}`} hitSlop={12}>
              <Icon icon={X} size={14} tone="fog" />
            </Pressable>
          </View>
        ) : null}
        <View style={styles.row}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask about your notes…"
            accessibilityLabel="Message the assistant"
            multiline
            maxLength={MAX_MESSAGE}
            placeholderTextColor={colors.fog}
            selectionColor={colors.accent}
            style={[styles.input, { color: colors.text, borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}
          />
          {chat.busy ? (
            <Pressable onPress={chat.stop} accessibilityRole="button" accessibilityLabel="Stop" style={[styles.send, { backgroundColor: colors.active }]}>
              <Icon icon={Square} size={18} tone="text" />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void send()}
              disabled={!input.trim()}
              accessibilityRole="button"
              accessibilityLabel="Send"
              accessibilityState={{ disabled: !input.trim() }}
              style={[styles.send, { backgroundColor: input.trim() ? colors.accent : colors.active }]}
            >
              <Icon icon={Send} size={18} tone={input.trim() ? "onAccent" : "fog"} />
            </Pressable>
          )}
        </View>
        {input.length > MAX_MESSAGE * 0.9 ? (
          <Text variant="meta" tone="fog" style={styles.counter}>
            {input.length} / {MAX_MESSAGE}
          </Text>
        ) : null}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerActions: { flexDirection: "row", alignItems: "center" },
  thread: { padding: space[4], flexGrow: 1 },
  sep: { height: space[4] },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space[3], paddingHorizontal: space[4] },
  center: { textAlign: "center" },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space[3], paddingTop: space[2], gap: space[2] },
  chip: { flexDirection: "row", alignItems: "center", gap: space[2], alignSelf: "flex-start", maxWidth: "100%", borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space[2], minHeight: 32 },
  flexShrink: { flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "flex-end", gap: space[2], paddingBottom: space[2] },
  input: { flex: 1, minHeight: touch.min, maxHeight: 160, paddingHorizontal: space[3], paddingTop: 11, paddingBottom: 11, borderWidth: 1, borderRadius: radius.panel, fontFamily: fonts.ui, fontSize: 16 },
  send: { width: touch.min, height: touch.min, borderRadius: touch.min / 2, alignItems: "center", justifyContent: "center" },
  counter: { textAlign: "right", paddingBottom: space[1] },
});
