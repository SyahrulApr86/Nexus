import { baseName, formatSize } from "@nexus/core/attachments";
import { kindOf, type AttachmentKind } from "@nexus/editor/markdown/attachments";
import { Directory, File as FsFile, Paths } from "expo-file-system";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { Stack, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import { File, FileAudio, FileText, FileVideo, Share } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { attachmentsApi } from "@/api/attachments";
import { Button } from "@/components/button";
import { Icon } from "@/components/icon";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Params = { path: string; mime?: string; size?: string };

const KIND_ICON = { pdf: FileText, audio: FileAudio, video: FileVideo, file: File, image: File } as const;
const KIND_LABEL: Record<AttachmentKind, string> = { image: "Image", pdf: "PDF", audio: "Audio", video: "Video", file: "File" };

/** Android's WebView has no PDF viewer; iOS shows PDFs, and both play audio and video. */
const shownInline = (kind: AttachmentKind) => kind === "audio" || kind === "video" || (kind === "pdf" && Platform.OS === "ios");

/**
 * The cache file for an attachment: one per vault path, so opening it again reuses the download.
 * The folder becomes a cache directory and the file keeps its own name, because that name is what
 * other apps see through "Open in…" (it used to be "Attachments_clip.mp4").
 */
function cacheFile(path: string): FsFile {
  const safe = (s: string) => s.replace(/[^\p{L}\p{N}. _-]+/gu, "_").slice(-120);
  const cut = path.lastIndexOf("/");
  const folder = cut === -1 ? "" : path.slice(0, cut);
  // A hash, not the folder's name: "A/B" and "A_B" must not share a directory.
  let h = 5381;
  for (const ch of folder) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  const dir = new Directory(Paths.cache, "attachments", h.toString(36));
  if (!dir.exists) dir.create({ intermediates: true });
  return new FsFile(dir, safe(path.slice(cut + 1)) || "file");
}

/**
 * One attachment, as the web attachment tab shows it: an image (pinch to zoom on iOS), audio and
 * video in a player, a PDF on iOS; anything the phone cannot show opens in another app through the
 * share sheet ("Open in…"). Files are downloaded once into the cache, with the session.
 */
export default function AttachmentScreen() {
  const { path, mime = "application/octet-stream", size } = useLocalSearchParams<Params>();
  const { api, vault } = useData();
  const { colors } = useTheme();
  const a = useMemo(() => attachmentsApi(api), [api]);
  const kind = kindOf(mime);
  const name = baseName(path);
  const qc = useQueryClient();
  // The image streams straight into expo-image with the session headers; other files are
  // downloaded into the cache once, for the player or for another app.
  const image = useQuery({ queryKey: [...keys.vault(vault), "attachment-source", path], queryFn: () => a.source(path), enabled: kind === "image" });
  const fileQuery = useMemo(
    () => ({
      queryKey: [...keys.vault(vault), "attachment-file", path],
      queryFn: async (): Promise<{ uri: string; dir: string }> => {
        const src = await a.source(path);
        const got = await FsFile.downloadFileAsync(src.uri, cacheFile(path), { headers: src.headers, idempotent: true });
        return { uri: got.uri, dir: got.parentDirectory.uri };
      },
      staleTime: Infinity,
    }),
    [a, path, vault],
  );
  const file = useQuery({ ...fileQuery, enabled: shownInline(kind) });
  const [shareError, setShareError] = useState<string | null>(null);
  const error = shareError ?? image.error?.message ?? file.error?.message ?? null;

  const [sharing, setSharing] = useState(false);
  const openElsewhere = async () => {
    setSharing(true);
    try {
      const f = await qc.fetchQuery(fileQuery);
      if (!(await Sharing.isAvailableAsync())) throw new Error("Opening files in other apps isn’t available on this device.");
      await Sharing.shareAsync(f.uri, { mimeType: mime, dialogTitle: name });
    } catch (e) {
      setShareError(e instanceof Error ? e.message : "Couldn’t open the file.");
    } finally {
      setSharing(false);
    }
  };

  const header = (
    <Stack.Screen
      options={{
        title: name,
        headerRight: () => (
          <Pressable
            onPress={() => void openElsewhere()}
            disabled={sharing}
            accessibilityRole="button"
            accessibilityLabel={`Open ${name} in another app`}
            hitSlop={8}
            style={styles.headerButton}
          >
            <Icon icon={Share} size={21} tone="accentInk" />
          </Pressable>
        ),
      }}
    />
  );

  if (error)
    return (
      <>
        {header}
        <ErrorState message={error} onRetry={() => {
            setShareError(null);
            void image.refetch();
            void file.refetch();
          }} />
      </>
    );

  if (kind === "image")
    return (
      <>
        {header}
        {image.data ? (
          <ScrollView
            style={{ backgroundColor: colors.sheet }}
            contentContainerStyle={styles.fill}
            maximumZoomScale={4}
            minimumZoomScale={1}
            centerContent
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
          >
            <Image source={image.data} style={styles.fill} contentFit="contain" accessibilityLabel={name} accessibilityIgnoresInvertColors transition={120} />
          </ScrollView>
        ) : (
          <LoadingState label={`Loading ${name}`} />
        )}
      </>
    );

  if (shownInline(kind))
    return (
      <>
        {header}
        {file.data ? (
          <WebView
            source={{ uri: file.data.uri }}
            originWhitelist={["file://*"]}
            allowFileAccess
            allowingReadAccessToURL={file.data.dir}
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            style={{ flex: 1, backgroundColor: colors.sheet }}
            accessibilityLabel={name}
          />
        ) : (
          <LoadingState label={`Downloading ${name}`} />
        )}
      </>
    );

  // A file the phone cannot show here: what it is, and the way to open it elsewhere.
  return (
    <>
      {header}
      <View style={[styles.card, { backgroundColor: colors.sheet }]}>
        <Icon icon={KIND_ICON[kind]} size={36} tone="slate" />
        <Text variant="heading" style={styles.center}>
          {name}
        </Text>
        <Text tone="slate" style={styles.center}>
          {[KIND_LABEL[kind], size ? formatSize(Number(size)) : null].filter(Boolean).join(" · ")}
        </Text>
        <Text variant="meta" tone="fog" style={styles.center}>
          {kind === "pdf" ? "Open it in a PDF viewer or Files." : "Nexus can’t show this kind of file. Open it in another app."}
        </Text>
        <View style={styles.action}>
          <Button label="Open in…" variant="primary" busy={sharing} onPress={() => void openElsewhere()} />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: "100%" },
  headerButton: { minWidth: touch.min, minHeight: touch.min, alignItems: "center", justifyContent: "center" },
  card: { flex: 1, alignItems: "center", justifyContent: "center", gap: space[3], padding: space[6] },
  center: { textAlign: "center" },
  action: { marginTop: space[2], minWidth: 180 },
});
