import { FlashList } from "@shopify/flash-list";
import { canvasTitle, readingOrder, type CanvasNode } from "@nexus/core/canvas";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { ImageIcon } from "lucide-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { attachmentUrl, listImages } from "@/api/canvas";
import { useAuth } from "@/auth/auth";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useTree } from "@/data/hooks";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** A page sheet (iOS) or full-screen dialog (Android) with a title bar: Cancel, title, Done. */
function Sheet({
  visible,
  title,
  onClose,
  onDone,
  doneLabel = "Done",
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  onDone?: () => void;
  doneLabel?: string;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.sheet, { backgroundColor: colors.raised }]} edges={["top", "bottom"]}>
        <View style={[styles.bar, { borderBottomColor: colors.hairline }]}>
          <Pressable onPress={onClose} accessibilityRole="button" style={styles.barButton}>
            <Text tone="accentInk">Cancel</Text>
          </Pressable>
          <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.barTitle}>
            {title}
          </Text>
          {onDone ? (
            <Pressable onPress={onDone} accessibilityRole="button" style={[styles.barButton, styles.barRight]}>
              <Text tone="accentInk" variant="bodyMedium">
                {doneLabel}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.barButton} />
          )}
        </View>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          {children}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

/** Edit a card's text, a group's label or a web card's address. */
export function EditSheet({
  visible,
  title,
  label,
  initial,
  multiline,
  placeholder,
  keyboard,
  validate,
  onClose,
  onSave,
}: {
  visible: boolean;
  title: string;
  label: string;
  initial: string;
  multiline?: boolean;
  placeholder?: string;
  keyboard?: "url" | "default";
  /** An error to show instead of saving, or null. */
  validate?: (v: string) => string | null;
  onClose: () => void;
  onSave: (v: string) => void;
}) {
  const { colors } = useTheme();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setValue(initial);
    setError(null);
  }
  const done = () => {
    const e = validate?.(value) ?? null;
    if (e) return setError(e);
    onSave(value);
  };
  return (
    <Sheet visible={visible} title={title} onClose={onClose} onDone={done}>
      <View style={[styles.pad, multiline && styles.flex]}>
        <TextInput
          value={value}
          onChangeText={(v) => {
            setValue(v);
            setError(null);
          }}
          autoFocus
          multiline={multiline}
          placeholder={placeholder}
          accessibilityLabel={label}
          keyboardType={keyboard === "url" ? "url" : "default"}
          autoCapitalize={keyboard === "url" ? "none" : "sentences"}
          autoCorrect={keyboard !== "url"}
          onSubmitEditing={multiline ? undefined : done}
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          textAlignVertical="top"
          style={[
            multiline ? styles.area : styles.input,
            { color: colors.text, borderColor: error ? colors.negative : colors.controlEdge, backgroundColor: colors.sheet },
          ]}
        />
        {error ? (
          <Text variant="meta" tone="negative" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}

/** Choose a note or canvas for a note card. */
export function NotePickerSheet({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (path: string, isCanvas: boolean) => void }) {
  const { colors } = useTheme();
  const tree = useTree();
  const [q, setQ] = useState("");
  const notes = useMemo(() => {
    const t = q.trim().toLowerCase();
    const all = tree.data?.notes ?? [];
    return all.filter((n) => !t || n.path.toLowerCase().includes(t)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 500);
  }, [tree.data, q]);
  return (
    <Sheet visible={visible} title="Add a note" onClose={onClose}>
      <View style={styles.pad}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Find a note"
          accessibilityLabel="Find a note"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          style={[styles.input, { color: colors.text, borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}
        />
      </View>
      {tree.isPending ? (
        <LoadingState />
      ) : (
        <FlashList
          data={notes}
          keyExtractor={(n) => n.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const isCanvas = /\.canvas$/i.test(item.path);
            return (
              <Pressable
                onPress={() => onPick(item.path, isCanvas)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule }, pressed && { backgroundColor: colors.active }]}
              >
                <Text variant="bodyMedium" numberOfLines={1}>
                  {isCanvas ? canvasTitle(item.name) : item.name}
                </Text>
                <Text variant="meta" tone="fog" numberOfLines={1}>
                  {item.path}
                </Text>
              </Pressable>
            );
          }}
        />
      )}
    </Sheet>
  );
}

/** Choose an image from the vault's attachments, for an image card or a group's background. */
export function ImagePickerSheet({ visible, title, onClose, onPick }: { visible: boolean; title: string; onClose: () => void; onPick: (path: string) => void }) {
  const { colors } = useTheme();
  const { api, vault } = useData();
  const { serverUrl, cookie } = useCookie();
  const images = useQuery({ queryKey: [...keys.vault(vault), "images"], queryFn: () => listImages(api), enabled: visible });
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (images.data ?? []).filter((a) => !t || a.path.toLowerCase().includes(t));
  }, [images.data, q]);
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <View style={styles.pad}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Filter by name or folder"
          accessibilityLabel="Filter images"
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          style={[styles.input, { color: colors.text, borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}
        />
      </View>
      {images.isPending ? (
        <LoadingState label="Loading images" />
      ) : images.isError ? (
        <ErrorState message={images.error.message} onRetry={() => void images.refetch()} />
      ) : !shown.length ? (
        <EmptyState icon={ImageIcon} title={images.data?.length ? "No image matches" : "No images yet"} body="Images uploaded to this vault show here." />
      ) : (
        <FlashList
          data={shown}
          numColumns={3}
          keyExtractor={(a) => a.id}
          contentContainerStyle={styles.grid}
          renderItem={({ item }) => (
            <Pressable onPress={() => onPick(item.path)} accessibilityRole="button" accessibilityLabel={item.path} style={styles.tile}>
              <Image
                source={{ uri: attachmentUrl(serverUrl, item.path), headers: cookie ? { Cookie: cookie } : undefined }}
                style={[styles.thumb, { backgroundColor: colors.sheet }]}
                contentFit="cover"
                recyclingKey={item.id}
              />
              <Text variant="meta" tone="slate" numberOfLines={1}>
                {item.path.split("/").pop()}
              </Text>
            </Pressable>
          )}
        />
      )}
    </Sheet>
  );
}

/** Every card in reading order, to jump to one (the web canvas's outline). */
export function OutlineSheet({ visible, nodes, onClose, onPick }: { visible: boolean; nodes: CanvasNode[]; onClose: () => void; onPick: (n: CanvasNode) => void }) {
  const { colors } = useTheme();
  const ordered = useMemo(() => readingOrder(nodes), [nodes]);
  return (
    <Sheet visible={visible} title="Outline" onClose={onClose}>
      {!ordered.length ? (
        <EmptyState icon={ImageIcon} title="No cards yet" body="Add a card with the + button." />
      ) : (
        <FlashList
          data={ordered}
          keyExtractor={(n) => n.id}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => onPick(item)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule }, pressed && { backgroundColor: colors.active }]}
            >
              <Text variant="meta" tone="fog">
                {item.type === "text" ? "Text" : item.type === "file" ? "Note or file" : item.type === "link" ? "Web page" : "Group"}
              </Text>
              <Text numberOfLines={2}>{summary(item)}</Text>
            </Pressable>
          )}
        />
      )}
    </Sheet>
  );
}

export function summary(n: CanvasNode) {
  if (n.type === "text") return n.text.split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "") || "Empty card";
  if (n.type === "file") return n.file;
  if (n.type === "link") return n.url;
  return n.label || "Untitled group";
}

/** The server address and the session cookie, for image requests (expo-image sends headers, not the cookie jar). */
export function useCookie() {
  const { serverUrl, cookie: getCookie } = useAuth();
  const q = useQuery({ queryKey: ["cookie", serverUrl], queryFn: () => getCookie(), staleTime: 60_000 });
  return { serverUrl, cookie: q.data ?? "" };
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  flex: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center", minHeight: touch.min + space[2], paddingHorizontal: space[2], borderBottomWidth: StyleSheet.hairlineWidth },
  barButton: { minWidth: 72, minHeight: touch.min, justifyContent: "center", paddingHorizontal: space[2] },
  barRight: { alignItems: "flex-end" },
  barTitle: { flex: 1, textAlign: "center" },
  pad: { padding: space[4], gap: space[2] },
  input: { minHeight: touch.min, paddingHorizontal: space[3], borderRadius: radius.control, borderWidth: 1, fontFamily: fonts.ui, fontSize: 16 },
  area: { flex: 1, padding: space[3], borderRadius: radius.control, borderWidth: 1, fontFamily: fonts.note, fontSize: 17, lineHeight: 26 },
  row: { minHeight: touch.row, paddingHorizontal: space[4], paddingVertical: space[2], justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  grid: { padding: space[2] },
  tile: { flex: 1, margin: space[1], gap: space[1] },
  thumb: { width: "100%", aspectRatio: 1, borderRadius: radius.control },
});
