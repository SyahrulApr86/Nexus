import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Text } from "@/components/text";
import { renderTemplate } from "@nexus/core/templates";
import { useAttachmentActions } from "@/data/attachments";
import { useTreeActions } from "@/data/hooks";
import { usePreferences } from "@/data/preferences";
import { useData } from "@/data/provider";
import { haptic } from "@/lib/haptics";
import { nameProblem, renamedPath } from "@/lib/names";
import { baseName, joinPath } from "@/lib/tree";
import { space } from "@/theme/tokens";

type Mode = "new-note" | "new-folder" | "rename-note" | "rename-folder" | "rename-attachment";
/** `template`: a new note starts from this template note (New from template). */
type Params = { mode: Mode; folder?: string; id?: string; path?: string; template?: string };

const TITLES: Record<Mode, { title: string; action: string }> = {
  "new-note": { title: "New note", action: "Create note" },
  "new-folder": { title: "New folder", action: "Create folder" },
  "rename-note": { title: "Rename note", action: "Rename" },
  "rename-folder": { title: "Rename folder", action: "Rename" },
  "rename-attachment": { title: "Rename file", action: "Rename" },
};

/** One sheet for naming things: new note, new folder, rename. Renaming rewrites links to the note on the server. */
export default function NameSheet() {
  const { mode, folder = "", id, path = "", template } = useLocalSearchParams<Params>();
  const actions = useTreeActions();
  const { repo } = useData();
  const templatePrefs = usePreferences().templates;
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const renaming = mode === "rename-note" || mode === "rename-folder" || mode === "rename-attachment";
  const attachments = useAttachmentActions();
  const [name, setName] = useState(renaming ? baseName(path) : "");
  const [error, setError] = useState<string | null>(null);
  const t = TITLES[mode] ?? TITLES["new-note"];
  const busy = loadingTemplate || Object.values(actions).some((m) => m.isPending) || attachments.rename.isPending;

  /** The template's text with {{title}}, {{date}} and {{time}} filled in for this note. */
  const startingText = async (title: string) => {
    if (!template) return "";
    setLoadingTemplate(true);
    try {
      const tpl = await repo.note(template);
      return renderTemplate(tpl.content, { title, now: new Date(), dateFormat: templatePrefs.dateFormat, timeFormat: templatePrefs.timeFormat });
    } finally {
      setLoadingTemplate(false);
    }
  };

  const submit = async () => {
    const problem = nameProblem(name);
    if (problem) return setError(problem);
    const fail = (e: Error) => setError(e.message);
    if (mode === "new-note") {
      let content = "";
      try {
        content = await startingText(name.trim());
      } catch (e) {
        return setError(e instanceof Error ? `Couldn’t read the template. ${e.message}` : "Couldn’t read the template.");
      }
      return actions.create.mutate(
        { path: joinPath(folder, name.trim()), content },
        {
          onSuccess: (n) => {
            haptic.success();
            router.dismiss();
            router.push({ pathname: "/note/[id]", params: { id: n.id } });
          },
          onError: fail,
        },
      );
    }
    if (mode === "new-folder")
      return actions.mkdir.mutate(joinPath(folder, name.trim()), {
        onSuccess: () => {
          haptic.success();
          router.back();
        },
        onError: fail,
      });
    const to = renamedPath(path, name);
    if (to === path) return router.back();
    if (mode === "rename-note" && id)
      return actions.rename.mutate({ id, path: to }, { onSuccess: () => router.back(), onError: fail });
    if (mode === "rename-attachment")
      return attachments.rename.mutate({ path, to }, { onSuccess: () => (haptic.success(), router.back()), onError: fail });
    if (mode === "rename-folder") actions.mvdir.mutate({ from: path, to }, { onSuccess: () => router.back(), onError: fail });
  };

  return (
    <Scroller contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: template && mode === "new-note" ? "New from template" : t.title }} />
      {folder && !renaming ? (
        <Text variant="meta" tone="fog">
          In {folder}
        </Text>
      ) : null}
      <Field
        label={mode.endsWith("folder") ? "Folder name" : mode === "rename-attachment" ? "File name" : "Note name"}
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        autoFocus
        selectTextOnFocus={renaming}
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
        error={error}
      />
      {mode === "rename-note" || mode === "rename-attachment" ? (
        <Text variant="meta" tone="fog">
          {mode === "rename-note" ? "Links to this note are updated to the new name." : "Links to this file in your notes are updated to the new name."}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button label={t.action} variant="primary" onPress={() => void submit()} busy={busy} />
      </View>
    </Scroller>
  );
}

/**
 * This sheet sizes itself to its contents. On Android react-native-screens already lifts such a
 * sheet above the keyboard; KeyboardAwareScrollView then added the keyboard's height again as
 * padding and scrolled the field out of the visible part, so the sheet showed up blank.
 */
const Scroller = Platform.OS === "android" ? ScrollView : KeyboardAwareScrollView;

const styles = StyleSheet.create({
  content: { padding: space[5], gap: space[3] },
  actions: { marginTop: space[2] },
});
