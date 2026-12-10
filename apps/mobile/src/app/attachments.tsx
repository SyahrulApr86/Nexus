import { appendEmbeds, baseName, embedLink, folderOf, formatSize, uploadFolder, uploadName, type LinkFormat } from "@nexus/core/attachments";
import { ATTACHMENT_LIMITS } from "@nexus/core/api-types";
import { MenuView } from "@react-native-menu/menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { Camera, File, FileAudio, FileText, FileVideo, FolderUp, ImageIcon, Link2, Paperclip } from "lucide-react-native";
import { memo, useEffect, useMemo, useState } from "react";
import { FlatList, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { ApiError } from "@/api/client";
import { attachmentsApi, type AttachmentInfo, type LocalFile } from "@/api/attachments";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Icon } from "@/components/icon";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { keys } from "@/data/keys";
import { useNoteEdit } from "@/data/note-edit";
import { usePatchPreferences, usePreferences } from "@/data/preferences";
import { useData } from "@/data/provider";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** `id`, `path`, `name`: the note the sheet was opened from; uploads are embedded in it. */
type Params = { id?: string; path?: string; name?: string };

const messageOf = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "That didn’t work. Try again.");

const kindIcon = (mime: string) =>
  mime.startsWith("image/") ? ImageIcon : mime === "application/pdf" ? FileText : mime.startsWith("audio/") ? FileAudio : mime.startsWith("video/") ? FileVideo : File;

/**
 * The vault's attachments: upload from the photo library, the camera or Files (into the folder the
 * attachment settings name, embedded in the note as a wikilink or markdown link), and rename,
 * move, delete or insert existing ones. Renaming or moving rewrites every link to the file on the
 * server, as on the web.
 */
export default function AttachmentsSheet() {
  const { id: noteId, path: notePath, name: noteName } = useLocalSearchParams<Params>();
  const { api, vault } = useData();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const edit = useNoteEdit();
  const a = useMemo(() => attachmentsApi(api), [api]);
  const key = keys.attachments(vault);
  const list = useQuery({ queryKey: key, queryFn: () => a.all(), staleTime: 0 });
  // Upload folder and link format follow the user across devices (synced preferences).
  const settings = usePreferences().attachments;
  const patchPrefs = usePatchPreferences();
  const [status, setStatus] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<AttachmentInfo | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);

  const shown = useMemo(() => {
    const items = [...(list.data ?? [])].sort((x, y) => (y.createdAt ?? "").localeCompare(x.createdAt ?? ""));
    const t = q.trim().toLowerCase();
    return t ? items.filter((x) => x.path.toLowerCase().includes(t)) : items;
  }, [list.data, q]);

  const setFormat = (linkFormat: LinkFormat) => {
    patchPrefs.mutate({ attachments: { linkFormat } }, { onError: (e) => setStatus(`Couldn’t save the link format. ${messageOf(e)}`) });
    haptic.tap();
  };

  const insert = async (paths: string[]) => {
    if (!noteId || !paths.length) return;
    await edit(noteId, (text) => appendEmbeds(text, paths, settings.linkFormat));
  };

  const upload = async (files: LocalFile[], sizes: (number | undefined)[]) => {
    const folder = uploadFolder(settings, notePath ?? null);
    const done: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if ((sizes[i] ?? 0) > ATTACHMENT_LIMITS.fileBytes) {
        setStatus(`${f.name} is larger than ${formatSize(ATTACHMENT_LIMITS.fileBytes)}, the most one file can be.`);
        continue;
      }
      setUploading(f.name);
      try {
        const info = await a.upload(f, folder);
        done.push(info.path);
      } catch (e) {
        haptic.warning();
        setStatus(`Couldn’t upload ${f.name}. ${messageOf(e)}`);
      }
    }
    setUploading(null);
    await finish(done);
  };

  /** After uploads or a link import: refresh the list and embed the new files in the note. */
  const finish = async (done: string[]) => {
    if (!done.length) return;
    void qc.invalidateQueries({ queryKey: key });
    try {
      await insert(done);
      haptic.success();
      const what = done.length === 1 ? baseName(done[0]) : `${done.length} files`;
      setStatus(noteId ? `Uploaded ${what} and added ${done.length === 1 ? "it" : "them"} to “${noteName ?? "the note"}”.` : `Uploaded ${what}.`);
    } catch (e) {
      setStatus(`Uploaded, but couldn’t add the link to the note. ${messageOf(e)}`);
    }
  };

  const fromLibrary = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], allowsMultipleSelection: true, selectionLimit: 10, quality: 1 });
    if (r.canceled) return;
    const now = new Date();
    await upload(
      r.assets.map((x) => {
        const mime = x.mimeType ?? (x.type === "video" ? "video/mp4" : "image/jpeg");
        return { uri: x.uri, mime, name: uploadName(x.fileName ?? "", mime, !x.fileName, now) };
      }),
      r.assets.map((x) => x.fileSize),
    );
  };
  const fromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      notify("Camera access is off", "Allow Nexus to use the camera in Settings to take a photo for a note.");
      return;
    }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 });
    if (r.canceled) return;
    const x = r.assets[0];
    const mime = x.mimeType ?? "image/jpeg";
    await upload([{ uri: x.uri, mime, name: uploadName(x.fileName ?? "", mime, true) }], [x.fileSize]);
  };
  const fromFiles = async () => {
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    await upload(
      r.assets.map((x) => ({ uri: x.uri, name: x.name, mime: x.mimeType ?? "application/octet-stream" })),
      r.assets.map((x) => x.size),
    );
  };

  const fromLink = async (url: string) => {
    const folder = uploadFolder(settings, notePath ?? null);
    setUploading(url);
    try {
      const info = await a.importUrl(url, folder);
      setLinkOpen(false);
      setUploading(null);
      await finish([info.path]);
      return null;
    } catch (e) {
      setUploading(null);
      haptic.warning();
      return messageOf(e);
    }
  };

  const remove = async (item: AttachmentInfo) => {
    const name = baseName(item.path);
    haptic.warning();
    const ok = await confirm({ title: `Delete ${name}?`, body: "Notes that embed it will show it as missing. This can’t be undone.", confirm: "Delete", danger: true });
    if (!ok) return;
    try {
      await a.remove(item.path);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) return setStatus(messageOf(e));
    }
    qc.setQueryData<AttachmentInfo[]>(key, (l = []) => l.filter((x) => x.path !== item.path));
    setStatus(`Deleted ${name}.`);
  };

  const onAction = async (item: AttachmentInfo, action: string) => {
    if (action === "open") {
      router.push({ pathname: "/attachment", params: { path: item.path, mime: item.mime, size: String(item.size) } });
    } else if (action === "insert") {
      try {
        await insert([item.path]);
        haptic.success();
        setStatus(`Added ${baseName(item.path)} to “${noteName ?? "the note"}”.`);
      } catch (e) {
        setStatus(messageOf(e));
      }
    } else if (action === "copy") {
      await Clipboard.setStringAsync(embedLink(item.path, settings.linkFormat));
      haptic.tap();
      setStatus("Embed link copied.");
    } else if (action === "rename") setEditing(item);
    else if (action === "delete") void remove(item);
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.sources}>
        <Source icon={ImageIcon} label="Photos" onPress={() => void fromLibrary()} disabled={!!uploading} />
        {Platform.OS !== "web" ? <Source icon={Camera} label="Camera" onPress={() => void fromCamera()} disabled={!!uploading} /> : null}
        <Source icon={FolderUp} label="Files" onPress={() => void fromFiles()} disabled={!!uploading} />
        <Source icon={Link2} label="Link" onPress={() => setLinkOpen((o) => !o)} disabled={!!uploading} />
      </View>
      <Text variant="meta" tone="fog">
        {`New files go to ${uploadFolder(settings, notePath ?? null) || "the vault root"}${noteId ? ` and are added to the end of “${noteName ?? "the note"}”` : ""}.`}
      </Text>
      {uploading || status ? (
        <Text variant="meta" tone="slate" accessibilityLiveRegion="polite">
          {uploading ? `Uploading ${uploading}…` : status}
        </Text>
      ) : null}
      {linkOpen ? <LinkPanel onCancel={() => setLinkOpen(false)} onImport={fromLink} /> : null}
      {editing ? (
        <RenamePanel
          item={editing}
          onCancel={() => setEditing(null)}
          onDone={(path, updatedLinks) => {
            setEditing(null);
            haptic.success();
            void qc.invalidateQueries({ queryKey: key });
            // Notes whose links were rewritten: refetch them (an open note merges the change in).
            if (updatedLinks) void qc.invalidateQueries({ queryKey: [...keys.vault(vault), "note"] });
            setStatus(updatedLinks ? `Renamed. Updated links in ${updatedLinks} ${updatedLinks === 1 ? "note" : "notes"}.` : `Saved as ${path}.`);
          }}
          rename={a.rename}
        />
      ) : null}
      <View style={styles.formatRow}>
        <Text variant="label" tone="slate" nativeID="format-label" style={styles.flex}>
          Insert links as
        </Text>
        <View style={[styles.segments, { borderColor: colors.controlEdge }]} accessibilityRole="radiogroup" accessibilityLabelledBy="format-label">
          {(["wiki", "markdown"] as const).map((f, i) => {
            const on = settings.linkFormat === f;
            return (
              <Pressable
                key={f}
                onPress={() => setFormat(f)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={[styles.segment, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.controlEdge }, on && { backgroundColor: colors.accentWash }]}
              >
                <Text variant="label" tone={on ? "accentInk" : "text"}>
                  {f === "wiki" ? "Wikilink" : "Markdown"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {list.data?.length ? (
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Find an attachment"
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Find an attachment"
          maxFontSizeMultiplier={2}
          style={[styles.search, { color: colors.text, backgroundColor: colors.sheet, borderColor: colors.controlEdge }]}
        />
      ) : null}
    </View>
  );

  if (list.isPending) return (<View style={styles.flex}>{header}<LoadingState label="Loading attachments" /></View>);
  if (list.isError) return (<View style={styles.flex}>{header}<ErrorState message={list.error.message} onRetry={() => void list.refetch()} /></View>);

  return (
    <FlatList
      data={shown}
      keyExtractor={(x) => x.id}
      ListHeaderComponent={header}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={shown.length ? styles.list : styles.fill}
      ListEmptyComponent={
        q ? (
          <EmptyState icon={Paperclip} title="No matching attachments" />
        ) : (
          <EmptyState icon={Paperclip} title="No attachments yet" body="Photos, PDFs and other files you add to notes are kept here, in your vault." />
        )
      }
      renderItem={({ item }) => <AttachmentRow item={item} canInsert={!!noteId} onAction={onAction} source={a.source} />}
    />
  );
}

function Source({ icon, label, onPress, disabled }: { icon: typeof Camera; label: string; onPress: () => void; disabled: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Add from ${label}`}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.source, { borderColor: colors.controlEdge, backgroundColor: pressed ? colors.hover : "transparent", opacity: disabled ? 0.55 : 1 }]}
    >
      <Icon icon={icon} size={20} tone="accentInk" />
      <Text variant="label">{label}</Text>
    </Pressable>
  );
}

type RowProps = {
  item: AttachmentInfo;
  canInsert: boolean;
  onAction: (item: AttachmentInfo, action: string) => void;
  source: (path: string) => Promise<{ uri: string; headers: Record<string, string> }>;
};

const AttachmentRow = memo(function AttachmentRow({ item, canInsert, onAction, source }: RowProps) {
  const { colors, scheme } = useTheme();
  const name = baseName(item.path);
  const folder = folderOf(item.path);
  const image = item.mime.startsWith("image/") && item.mime !== "image/svg+xml";
  const actions = [
    { id: "open", title: "Open", image: Platform.select({ ios: "arrow.up.forward.square", default: undefined }) },
    ...(canInsert ? [{ id: "insert", title: "Add to note", image: Platform.select({ ios: "text.badge.plus", default: undefined }) }] : []),
    { id: "copy", title: "Copy embed link", image: Platform.select({ ios: "doc.on.doc", default: undefined }) },
    { id: "rename", title: "Rename or move", image: Platform.select({ ios: "pencil", default: undefined }) },
    { id: "delete", title: "Delete", attributes: { destructive: true }, image: Platform.select({ ios: "trash", default: undefined }) },
  ];
  return (
    <MenuView title={name} themeVariant={scheme} actions={actions} onPressAction={({ nativeEvent }) => onAction(item, nativeEvent.event)}>
      <View
        style={[styles.row, { borderBottomColor: colors.rule }]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${name}${folder ? `, in ${folder}` : ""}, ${formatSize(item.size)}`}
        accessibilityHint="Shows what you can do with this file"
        accessibilityActions={actions.map((x) => ({ name: x.id, label: x.title }))}
        onAccessibilityAction={(e) => onAction(item, e.nativeEvent.actionName)}
      >
        {image ? <Thumb path={item.path} source={source} /> : (
          <View style={[styles.thumb, { backgroundColor: colors.active }]}>
            <Icon icon={kindIcon(item.mime)} size={20} tone="slate" />
          </View>
        )}
        <View style={styles.flex}>
          <Text variant="bodyMedium" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="meta" tone="fog" numberOfLines={1} style={styles.tabular}>
            {[folder, formatSize(item.size)].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </View>
    </MenuView>
  );
});

/** An image thumbnail: the file needs the session cookie, so the source carries the headers. */
function Thumb({ path, source }: { path: string; source: RowProps["source"] }) {
  const { colors } = useTheme();
  const [src, setSrc] = useState<{ uri: string; headers: Record<string, string> } | null>(null);
  useEffect(() => {
    let live = true;
    void source(path).then((s) => live && setSrc(s));
    return () => {
      live = false;
    };
  }, [path, source]);
  return (
    <View style={[styles.thumb, { backgroundColor: colors.active }]}>
      {src ? <Image source={src} style={styles.thumbImage} contentFit="cover" recyclingKey={path} transition={120} accessibilityIgnoresInvertColors /> : null}
    </View>
  );
}

/** An image's web address to download into the vault (the server fetches it; images only, as on the web). */
function LinkPanel({ onCancel, onImport }: { onCancel: () => void; onImport: (url: string) => Promise<string | null> }) {
  const { colors } = useTheme();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const url = value.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return setError("Enter a web address that starts with http:// or https://.");
    setBusy(true);
    const problem = await onImport(url);
    setBusy(false);
    if (problem) setError(problem);
  };
  return (
    <View style={[styles.panel, { backgroundColor: colors.sheet, borderColor: colors.mist }]}>
      <Field
        label="Image address"
        value={value}
        onChangeText={(v) => {
          setValue(v);
          setError(null);
        }}
        placeholder="https://example.com/photo.png"
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        error={error}
      />
      <Text variant="meta" tone="fog">
        Nexus downloads the image and keeps a copy in your vault, so the note doesn’t depend on the website.
      </Text>
      <View style={styles.panelActions}>
        <View style={styles.flex}>
          <Button label="Download" variant="primary" busy={busy} onPress={() => void submit()} />
        </View>
        <Button label="Cancel" variant="text" onPress={onCancel} />
      </View>
    </View>
  );
}

function RenamePanel({
  item,
  onCancel,
  onDone,
  rename,
}: {
  item: AttachmentInfo;
  onCancel: () => void;
  onDone: (path: string, updatedLinks: number) => void;
  rename: (path: string, newPath: string) => Promise<{ path: string; updatedLinks: number }>;
}) {
  const { colors } = useTheme();
  const [value, setValue] = useState(item.path);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const to = value
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (!to) return setError("Enter a file name.");
    if (to === item.path) return onCancel();
    setBusy(true);
    try {
      const r = await rename(item.path, to);
      onDone(r.path, r.updatedLinks);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={[styles.panel, { backgroundColor: colors.sheet, borderColor: colors.mist }]}>
      <Field
        label="Name and folder"
        value={value}
        onChangeText={(v) => {
          setValue(v);
          setError(null);
        }}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        error={error}
      />
      <Text variant="meta" tone="fog">
        Change the folder part to move it. Links to the file in your notes are updated.
      </Text>
      <View style={styles.panelActions}>
        <View style={styles.flex}>
          <Button label="Save" variant="primary" busy={busy} onPress={() => void save()} />
        </View>
        <Button label="Cancel" variant="text" onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fill: { flexGrow: 1 },
  list: { paddingBottom: space[8] },
  header: { padding: space[4], gap: space[3] },
  sources: { flexDirection: "row", gap: space[2] },
  source: { flex: 1, minHeight: touch.row + 8, borderWidth: 1, borderRadius: radius.control, alignItems: "center", justifyContent: "center", gap: space[1] },
  formatRow: { flexDirection: "row", alignItems: "center", gap: space[3] },
  segments: { flexDirection: "row", borderWidth: 1, borderRadius: radius.control, overflow: "hidden" },
  segment: { minHeight: touch.min - 4, paddingHorizontal: space[3], alignItems: "center", justifyContent: "center" },
  search: { minHeight: touch.min, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space[3], fontFamily: fonts.ui, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], paddingHorizontal: space[4], minHeight: touch.row + 8, paddingVertical: space[2], borderBottomWidth: StyleSheet.hairlineWidth },
  thumb: { width: 44, height: 44, borderRadius: radius.key, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  thumbImage: { width: 44, height: 44 },
  tabular: { fontVariant: ["tabular-nums"] },
  panel: { padding: space[4], gap: space[3], borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  panelActions: { flexDirection: "row", alignItems: "center", gap: space[2] },
});
