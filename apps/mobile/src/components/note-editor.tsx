import { MenuView } from "@react-native-menu/menu";
import { router, Stack } from "expo-router";
import { BookOpen, Ellipsis, Link as LinkIcon, ListTree, Minimize2, PencilLine } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PixelRatio, Platform, Pressable, StyleSheet, View } from "react-native";
import type { NoteDetail } from "@/api/types";
import { useBookmarks, useToggleBookmark } from "@/data/bookmarks";
import { useNote, useTree, useTreeActions } from "@/data/hooks";
import { useData } from "@/data/provider";
import { useNoteSession } from "@/data/use-note-session";
import type { EditorCommand, EditorHandle, EditorMode, EditorTheme } from "@/editor/bridge";
import { MAX_LINK_SUGGESTIONS } from "@/editor/bridge";
import NoteEditorDom from "@/editor/note-editor.dom";
import { setEditorPrefs, useEditorPrefs } from "@/editor/prefs";
import { EditorToolbar } from "@/editor/toolbar";
import { quiet, useEditorHost } from "@/editor/use-editor-host";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { parentOf } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Icon } from "./icon";
import { SaveStatus } from "./save-status";
import { ErrorState, LoadingState } from "./states";
import { Text } from "./text";

/**
 * One note, open for reading and writing. Shared by the pushed note screen and the Today tab.
 * `title`: a fixed header title (Today); otherwise the note's name.
 */
export function NoteEditor({ id, title }: { id: string; title?: string }) {
  const note = useNote(id);
  if (note.isPending) return (<><Stack.Screen options={{ title: title ?? "" }} /><LoadingState label="Opening note" /></>);
  if (note.isError || !note.data)
    return (
      <>
        <Stack.Screen options={{ title: title ?? "" }} />
        <ErrorState message={note.error?.message ?? "This note is gone."} onRetry={() => void note.refetch()} />
      </>
    );
  // Keyed by id: another note gets a fresh session and editor, never this one's unsaved text.
  return <LoadedNote key={note.data.id} note={note.data} title={title} />;
}

function LoadedNote({ note: n, title }: { note: NoteDetail; title?: string }) {
  const { colors, scheme } = useTheme();
  const tree = useTree();
  const { repo } = useData();
  const actions = useTreeActions();
  const editor = useRef<EditorHandle | null>(null);
  const insets = useSafeAreaInsets();
  const [focused, setFocused] = useState(false);
  const [mergedNotice, setMergedNotice] = useState(false);

  // The DOM component's handle has no methods until its WebView has loaded: until then the text is
  // only recorded in the session, and onReady sends it.
  const ready = useRef(false);
  // After unmount a bridge call fails inside expo's DOM proxy, which drops the native promise, so
  // the rejection ("DomWebView.injectJavaScript rejected") is unhandled and out of reach of quiet().
  // Late callers (a socket closing, a save landing) check `ready` first.
  useEffect(
    () => () => {
      ready.current = false;
    },
    [],
  );
  const setDoc = useCallback((text: string) => {
    if (ready.current && typeof editor.current?.setDoc === "function") quiet(editor.current.setDoc(text));
  }, []);
  const onMerged = useCallback(() => {
    setMergedNotice(true);
    setTimeout(() => setMergedNotice(false), 4000);
  }, []);
  const { state, session } = useNoteSession(n, setDoc, onMerged);
  const host = useEditorHost({ noteId: n.id, session, editor, ready });
  const editorPrefs = useEditorPrefs();
  const [reader, setReader] = useState(false);
  const mode = useMemo<EditorMode>(
    () => ({ livePreview: editorPrefs.livePreview, reader, typewriter: editorPrefs.typewriter }),
    [editorPrefs.livePreview, editorPrefs.typewriter, reader],
  );
  const focusMode = editorPrefs.focus;
  // Query results follow changes made elsewhere (the tree refetches on live events).
  useEffect(() => {
    if (ready.current && typeof editor.current?.refreshQueries === "function") quiet(editor.current.refreshQueries());
  }, [tree.dataUpdatedAt]);
  // Sent to the editor once: later text goes through setDoc, so the WebView is not sent the whole
  // note again on every render.
  const [initialDoc] = useState(() => session.text);

  const noteNames = useMemo(() => {
    const notes = tree.data?.notes ?? [];
    const sorted = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return [...new Set(sorted.map((x) => x.name))].slice(0, MAX_LINK_SUGGESTIONS);
  }, [tree.data]);

  const editorTheme = useMemo<EditorTheme>(
    () => ({ scheme, palette: colors, fontScale: Math.min(PixelRatio.getFontScale(), 2) }),
    [colors, scheme],
  );

  const openLink = useCallback(
    async (target: string) => {
      try {
        // A link into this note (`[[#Heading]]`): nothing to open.
        if (!target) return;
        await session.saveNow();
        const found = await repo.resolve(target);
        if (found) return router.push({ pathname: "/note/[id]", params: { id: found.id } });
        const ok = await confirm({ title: `Create “${target}”?`, body: "No note has this name yet.", confirm: "Create note" });
        if (!ok) return;
        const created = await repo.resolve(target, true);
        if (created) {
          haptic.success();
          router.push({ pathname: "/note/[id]", params: { id: created.id } });
        }
      } catch (e) {
        notify("Couldn’t open the link", e instanceof Error ? e.message : undefined);
      }
    },
    [repo, session],
  );

  const onCommand = useCallback((c: EditorCommand) => {
    if (typeof editor.current?.exec === "function") quiet(editor.current.exec(c));
  }, []);
  const onReady = useCallback(async () => {
    ready.current = true;
    if (session.text !== initialDoc && typeof editor.current?.setDoc === "function") quiet(editor.current.setDoc(session.text));
  }, [session, initialDoc]);
  const backlinks = n.backlinks.length;
  const bookmarks = useBookmarks();
  const toggleBookmark = useToggleBookmark();
  const bookmarked = !!bookmarks.data?.some((b) => b.noteId === n.id);

  const more = (
    <MenuView
      title={n.name}
      themeVariant={scheme}
      actions={[
        bookmarked
          ? { id: "unbookmark", title: "Remove bookmark", image: Platform.select({ ios: "bookmark.slash", default: undefined }) }
          : { id: "bookmark", title: "Bookmark", image: Platform.select({ ios: "bookmark", default: undefined }) },
        { id: "template", title: "Insert template", image: Platform.select({ ios: "doc.on.doc", default: undefined }) },
        { id: "attachments", title: "Attachments…", image: Platform.select({ ios: "paperclip", default: undefined }) },
        { id: "share", title: "Share…", image: Platform.select({ ios: "square.and.arrow.up", default: undefined }) },
        { id: "history", title: "Version history", image: Platform.select({ ios: "clock.arrow.circlepath", default: undefined }) },
        {
          id: "view",
          title: "View",
          image: Platform.select({ ios: "slider.horizontal.3", default: undefined }),
          subactions: [
            {
              id: "live-preview",
              title: "Live preview",
              state: editorPrefs.livePreview ? "on" : "off",
              image: Platform.select({ ios: "eye", default: undefined }),
            },
            {
              id: "focus",
              title: "Focus mode",
              state: focusMode ? "on" : "off",
              image: Platform.select({ ios: "rectangle.expand.vertical", default: undefined }),
            },
            {
              id: "typewriter",
              title: "Typewriter scrolling",
              state: editorPrefs.typewriter ? "on" : "off",
              image: Platform.select({ ios: "text.aligncenter", default: undefined }),
            },
          ],
        },
        { id: "rename", title: "Rename", image: Platform.select({ ios: "pencil", default: undefined }) },
        { id: "move", title: "Move to…", image: Platform.select({ ios: "folder", default: undefined }) },
        // visual track: this note's neighbourhood, and the assistant with this note as context
        { id: "graph", title: "Local graph", image: Platform.select({ ios: "point.3.connected.trianglepath.dotted", default: undefined }) },
        { id: "assistant", title: "Ask the assistant", image: Platform.select({ ios: "bubble.left.and.text.bubble.right", default: undefined }) },
        { id: "delete", title: "Delete", attributes: { destructive: true }, image: Platform.select({ ios: "trash", default: undefined }) },
      ]}
      onPressAction={async ({ nativeEvent }) => {
        const e = nativeEvent.event;
        if (e === "live-preview") return setEditorPrefs({ livePreview: !editorPrefs.livePreview });
        if (e === "focus") return setEditorPrefs({ focus: !focusMode });
        if (e === "typewriter") return setEditorPrefs({ typewriter: !editorPrefs.typewriter });
        if (e === "bookmark" || e === "unbookmark") {
          haptic.tap();
          toggleBookmark.mutate(
            { noteId: n.id, on: e === "bookmark", path: n.path, name: n.name },
            { onError: (err) => notify(e === "bookmark" ? "Couldn’t bookmark the note" : "Couldn’t remove the bookmark", err.message) },
          );
          return;
        }
        if (e === "template") return router.push({ pathname: "/templates", params: { mode: "insert", id: n.id, name: n.name } });
        if (e === "attachments") return router.push({ pathname: "/attachments", params: { id: n.id, path: n.path, name: n.name } });
        await session.saveNow();
        if (e === "share") return router.push({ pathname: "/share/[id]", params: { id: n.id, name: n.name } });
        if (e === "history") return router.push({ pathname: "/history/[id]", params: { id: n.id, name: n.name } });
        if (nativeEvent.event === "rename") router.push({ pathname: "/name", params: { mode: "rename-note", id: n.id, path: n.path } });
        else if (nativeEvent.event === "move") router.push({ pathname: "/move", params: { kind: "note", id: n.id, path: n.path } });
        else if (nativeEvent.event === "graph") router.push({ pathname: "/graph", params: { note: n.id, scope: "local" } });
        else if (nativeEvent.event === "assistant") router.push({ pathname: "/assistant", params: { note: n.id } });
        else if (nativeEvent.event === "delete") {
          haptic.warning();
          if (await confirm({ title: `Delete “${n.name}”?`, confirm: "Delete note", danger: true }))
            actions.remove.mutate(n.id, { onSuccess: () => router.back(), onError: (e) => notify("Couldn’t delete the note", e.message) });
        }
      }}
    >
      <HeaderButton label="More actions" icon={Ellipsis} />
    </MenuView>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.sheet }]}>
      <Stack.Screen
        options={{
          title: title ?? n.name,
          // Focus mode: the note alone, with one way out in the corner.
          headerShown: !focusMode,
          headerRight: () => (
            <View style={styles.headerActions}>
              <HeaderButton
                label={reader ? "Edit note" : "Read note"}
                icon={reader ? PencilLine : BookOpen}
                onPress={() => {
                  haptic.tap();
                  setReader((r) => !r);
                }}
              />
              <HeaderButton
                label={`Linked mentions, ${backlinks}`}
                icon={LinkIcon}
                badge={backlinks}
                onPress={() => router.push({ pathname: "/backlinks/[id]", params: { id: n.id } })}
              />
              <HeaderButton label="Properties" icon={ListTree} onPress={() => router.push({ pathname: "/properties/[id]", params: { id: n.id } })} />
              {more}
            </View>
          ),
        }}
      />
      {focusMode ? null : <SaveStatus state={state} folder={parentOf(n.path)} noteId={n.id} peers={host.collabStatus.peers} />}
      {focusMode ? (
        <Pressable
          onPress={() => setEditorPrefs({ focus: false })}
          accessibilityRole="button"
          accessibilityLabel="Leave focus mode"
          hitSlop={8}
          style={[styles.focusExit, { top: insets.top + space[2], backgroundColor: colors.raised, borderColor: colors.mist }]}
        >
          <Icon icon={Minimize2} size={18} tone="slate" />
        </Pressable>
      ) : null}
      {mergedNotice ? (
        <View style={[styles.notice, { backgroundColor: colors.raised, borderColor: colors.mist }]} accessibilityLiveRegion="polite">
          <View style={[styles.noticeDot, { backgroundColor: colors.accent }]} />
          <Text variant="label">Merged a change made elsewhere</Text>
        </View>
      ) : null}
      <View style={styles.editor}>
        <NoteEditorDom
          ref={editor as never}
          {...host.props}
          initialDoc={initialDoc}
          noteNames={noteNames}
          theme={editorTheme}
          mode={mode}
          onChange={async (text) => session.change(text)}
          onOpenLink={async (target) => openLink(target)}
          onFocusChange={async (f) => setFocused(f)}
          onReady={onReady}
          dom={{
            style: { flex: 1, backgroundColor: colors.sheet },
            containerStyle: { flex: 1 },
            keyboardDisplayRequiresUserAction: false,
            hideKeyboardAccessoryView: true,
            textZoom: 100,
            overScrollMode: "never",
          }}
        />
      </View>
      <EditorToolbar visible={focused && !reader} onCommand={onCommand} />
    </View>
  );
}

function HeaderButton({ label, icon, onPress, badge }: { label: string; icon: typeof LinkIcon; onPress?: () => void; badge?: number }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4} style={styles.headerButton}>
      <Icon icon={icon} size={21} tone="accentInk" />
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.accentWash }]}>
          <Text variant="meta" tone="accentInk" style={styles.badgeText} maxFontSizeMultiplier={1.2}>
            {badge > 99 ? "99+" : badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  editor: { flex: 1 },
  headerActions: { flexDirection: "row", alignItems: "center" },
  headerButton: { minWidth: touch.min - 4, minHeight: touch.min, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: 4, right: 0, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 10, lineHeight: 14, fontVariant: ["tabular-nums"] },
  notice: {
    position: "absolute",
    top: 40,
    alignSelf: "center",
    zIndex: 2,
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  noticeDot: { width: 6, height: 6, borderRadius: 3 },
  focusExit: {
    position: "absolute",
    right: space[3],
    zIndex: 3,
    width: touch.min,
    height: touch.min,
    borderRadius: touch.min / 2,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
});
