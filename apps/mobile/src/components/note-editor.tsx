import { adjacentDaily, dailyDate, startOfDay } from "@nexus/core/daily";
import { emptyCanvas, serializeCanvas } from "@nexus/core/canvas";
import { countWords } from "@nexus/core/markdown";
import { MenuView } from "@react-native-menu/menu";
import * as Clipboard from "expo-clipboard";
import { router, Stack } from "expo-router";
import { BookOpen, Ellipsis, Link as LinkIcon, ListTree, Minimize2, PencilLine } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PixelRatio, Platform, Pressable, StyleSheet, View } from "react-native";
import type { NoteDetail } from "@/api/types";
import { useBookmarks, useToggleBookmark } from "@/data/bookmarks";
import { useNote, useTree, useTreeActions } from "@/data/hooks";
import { openNotes } from "@/data/open-notes";
import { usePreferences } from "@/data/preferences";
import { useNoteSession } from "@/data/use-note-session";
import type { EditorCommand, EditorHandle, EditorMode, EditorTheme } from "@/editor/bridge";
import { MAX_LINK_SUGGESTIONS } from "@/editor/bridge";
import NoteEditorDom from "@/editor/note-editor.dom";
import type { HotkeyAction } from "@/editor/hotkeys";
import { setEditorPrefs, useEditorPrefs } from "@/editor/prefs";
import { EditorToolbar } from "@/editor/toolbar";
import { quiet, useEditorHost } from "@/editor/use-editor-host";
import { useWhileAlive } from "@/editor/while-alive";
import { confirm, notify } from "@/lib/confirm";
import { useOpenLink } from "@/lib/open-link";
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
  const actions = useTreeActions();
  const editor = useRef<EditorHandle | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const insets = useSafeAreaInsets();
  const [focused, setFocused] = useState(false);
  // A short notice over the note ("Merged a change made elsewhere", "Path copied").
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((text: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => setNotice(null), 3000);
  }, []);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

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
    flash("Merged a change made elsewhere");
  }, [flash]);
  const { state, session } = useNoteSession(n, setDoc, onMerged);
  const host = useEditorHost({ noteId: n.id, session, editor, ready });
  const hostActions = useWhileAlive(host.props);
  const { openAttachment } = host;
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

  const followLink = useOpenLink();
  const openLink = useCallback(
    async (target: string) => {
      // A link into this note (`[[#Heading]]`): nothing to open.
      if (!target) return;
      // `[[report.pdf]]`: the attachment, not a new note named after it.
      if (openAttachment(target)) return;
      await session.saveNow();
      await followLink(target);
    },
    [followLink, session, openAttachment],
  );

  // The outline sheet scrolls this editor to a heading (out of the reading view first, as on the web).
  const readerRef = useRef(false);
  useEffect(() => {
    readerRef.current = reader;
  }, [reader]);
  useEffect(() => {
    return openNotes.onJump(n.id, (line) => {
      const go = () => {
        if (typeof editor.current?.exec === "function") quiet(editor.current.exec({ type: "scrollToLine", line }));
      };
      if (readerRef.current) {
        setReader(false);
        setTimeout(go, 120);
      } else go();
    });
  }, [n.id]);

  // Word and character counts for the status line: follow the text at most every 400 ms, not each keystroke.
  const canvas = n.path.endsWith(".canvas");
  const [counts, setCounts] = useState(() => ({ words: countWords(session.text), chars: session.text.length }));
  const countTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recount = useCallback((text: string) => {
    if (countTimer.current) clearTimeout(countTimer.current);
    countTimer.current = setTimeout(() => setCounts({ words: countWords(text), chars: text.length }), 400);
  }, []);
  useEffect(() => () => {
    if (countTimer.current) clearTimeout(countTimer.current);
  }, []);

  // Previous / next daily note, when this note is one (the web palette's commands).
  const prefs = usePreferences();
  const dailyCfg = useMemo(() => ({ folder: prefs.daily.folder, format: prefs.daily.format.trim() || "YYYY-MM-DD" }), [prefs.daily.folder, prefs.daily.format]);
  const thisDay = useMemo(() => dailyDate(n.path, dailyCfg), [n.path, dailyCfg]);
  const stepDaily = useCallback(
    (dir: -1 | 1) => {
      const hit = adjacentDaily(tree.data?.notes ?? [], dailyCfg, thisDay ?? startOfDay(new Date()), dir);
      if (hit) router.replace({ pathname: "/note/[id]", params: { id: hit.note.id } });
      else flash(dir < 0 ? "No earlier daily note" : "No later daily note");
    },
    [tree.data, dailyCfg, thisDay, flash],
  );

  // "Copy block link": the editor works out the link (adding a block id if needed), the phone copies it.
  const onCopyLink = useCallback(
    async (link: string, kind: "heading" | "block" | "none") => {
      if (kind === "none" || !link) return flash("Put the cursor on a heading or paragraph first");
      await Clipboard.setStringAsync(link);
      haptic.tap();
      flash(kind === "heading" ? "Heading link copied" : "Block link copied");
    },
    [flash],
  );

  // App shortcuts from a hardware keyboard (the web's, see editor/hotkeys.ts).
  const onHotkey = useCallback(
    async (action: HotkeyAction) => {
      if (action === "save") return void session.saveNow();
      if (action === "toggle-reader") return setReader((r) => !r);
      if (action === "focus") return setEditorPrefs({ focus: !focusMode });
      await session.saveNow();
      if (action === "back") return router.canGoBack() ? router.back() : undefined;
      if (action === "switcher" || action === "commands") return router.push("/switcher");
      if (action === "new-note") return router.push({ pathname: "/name", params: { mode: "new-note", folder: parentOf(n.path) } });
      if (action === "graph") return router.push("/graph");
      if (action === "today") return router.navigate("/today");
      if (action === "search") return router.navigate("/search");
      if (action === "settings") return router.navigate("/settings");
    },
    [session, focusMode, n.path],
  );

  const onCommand = useCallback((c: EditorCommand) => {
    if (typeof editor.current?.exec === "function") quiet(editor.current.exec(c));
  }, []);
  const onReady = useCallback(async () => {
    ready.current = true;
    if (session.text !== initialDoc && typeof editor.current?.setDoc === "function") quiet(editor.current.setDoc(session.text));
  }, [session, initialDoc]);
  // Every action the editor can call, answered only while this screen is mounted (see whileAlive).
  const editorActions = useWhileAlive({
    onChange: async (text: string) => {
      session.change(text);
      recount(text);
    },
    onOpenLink: async (target: string) => openLink(target),
    onFocusChange: async (f: boolean) => setFocused(f),
    onHotkey,
    onCopyLink,
    onReady,
  });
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
        ...(!canvas ? [{ id: "diagram", title: "Insert diagram", image: Platform.select({ ios: "rectangle.3.group", default: undefined }) }] : []),
        { id: "attachments", title: "Attachments…", image: Platform.select({ ios: "paperclip", default: undefined }) },
        { id: "share", title: "Share…", image: Platform.select({ ios: "square.and.arrow.up", default: undefined }) },
        { id: "history", title: "Version history", image: Platform.select({ ios: "clock.arrow.circlepath", default: undefined }) },
        { id: "outline", title: "Outline", image: Platform.select({ ios: "list.bullet.indent", default: undefined }) },
        { id: "outgoing", title: "Outgoing links", image: Platform.select({ ios: "arrow.up.right", default: undefined }) },
        ...(thisDay
          ? [
              { id: "daily-prev", title: "Previous daily note", image: Platform.select({ ios: "chevron.left", default: undefined }) },
              { id: "daily-next", title: "Next daily note", image: Platform.select({ ios: "chevron.right", default: undefined }) },
            ]
          : []),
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
        { id: "copy-path", title: "Copy path", image: Platform.select({ ios: "doc.on.clipboard", default: undefined }) },
        ...(canvas || reader ? [] : [{ id: "block-link", title: "Copy block link", image: Platform.select({ ios: "link", default: undefined }) }]),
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
        if (e === "diagram") {
          if (actions.create.isPending) return;
          let created: Awaited<ReturnType<typeof actions.create.mutateAsync>> | undefined;
          try {
            const folder = parentOf(n.path);
            const name = `${n.name.replace(/[\[\]|#]/g, "-")} - Diagram.canvas`;
            created = await actions.create.mutateAsync({ path: folder ? `${folder}/${name}` : name, content: serializeCanvas(emptyCanvas()) });
            if (!mounted.current) return;
            const text = session.text;
            session.edit(`${text}${text && !text.endsWith("\n\n") ? text.endsWith("\n") ? "\n" : "\n\n" : ""}![[${created.path}]]\n`);
            flash("Diagram added to note");
          } catch (error) {
            if (mounted.current) notify(created ? "Diagram created, but couldn’t add it to the note" : "Couldn’t create the diagram", error instanceof Error ? error.message : "Please try again.");
          }
          return;
        }
        if (e === "copy-path") {
          await Clipboard.setStringAsync(canvas ? n.path : `${n.path}.md`);
          haptic.tap();
          return flash("Path copied");
        }
        if (e === "block-link") {
          if (typeof editor.current?.exec === "function") quiet(editor.current.exec({ type: "copyBlockLink", name: n.name }));
          return;
        }
        if (e === "daily-prev" || e === "daily-next") {
          await session.saveNow();
          return stepDaily(e === "daily-prev" ? -1 : 1);
        }
        if (e === "attachments") return router.push({ pathname: "/attachments", params: { id: n.id, path: n.path, name: n.name } });
        await session.saveNow();
        if (e === "share") return router.push({ pathname: "/share/[id]", params: { id: n.id, name: n.name } });
        if (e === "history") return router.push({ pathname: "/history/[id]", params: { id: n.id, name: n.name } });
        if (e === "outline") return router.push({ pathname: "/outline/[id]", params: { id: n.id } });
        if (e === "outgoing") return router.push({ pathname: "/outgoing/[id]", params: { id: n.id } });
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
      {focusMode ? null : <SaveStatus state={state} folder={parentOf(n.path)} noteId={n.id} peers={host.collabStatus.peers} counts={canvas ? undefined : counts} />}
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
      {notice ? (
        <View style={[styles.notice, { backgroundColor: colors.raised, borderColor: colors.mist }]} accessibilityLiveRegion="polite">
          <View style={[styles.noticeDot, { backgroundColor: colors.accent }]} />
          <Text variant="label">{notice}</Text>
        </View>
      ) : null}
      <View style={styles.editor}>
        <NoteEditorDom
          ref={editor as never}
          {...hostActions}
          {...editorActions}
          initialDoc={initialDoc}
          noteNames={noteNames}
          theme={editorTheme}
          mode={mode}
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
