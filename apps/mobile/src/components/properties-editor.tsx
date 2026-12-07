import {
  convertValue,
  fits,
  keyProblem,
  PROP_TYPES,
  readProperties,
  removeProperty,
  renameProperty,
  setProperty,
  type Property,
  type PropType,
  type PropValue,
} from "@nexus/core/markdown";
import { MenuView } from "@react-native-menu/menu";
import { Ellipsis, ExternalLink, Plus, X } from "lucide-react-native";
import { useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Switch, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useNoteEdit } from "@/data/note-edit";
import { usePatchPreferences, usePreferences } from "@/data/preferences";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Button } from "./button";
import { Field } from "./field";
import { Icon } from "./icon";
import { Text } from "./text";

/** The web properties panel's type names. */
export const TYPE_LABEL: Record<PropType, string> = {
  text: "Text",
  list: "List",
  number: "Number",
  checkbox: "Checkbox",
  date: "Date",
  datetime: "Date and time",
};

const PLACEHOLDER: Partial<Record<PropType, string>> = { date: "YYYY-MM-DD", datetime: "YYYY-MM-DDTHH:mm", number: "0", text: "Empty" };

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

/**
 * The note's frontmatter as editable properties, with the web panel's rules (@nexus/core
 * frontmatter-edit): typed values, add, rename, change type, remove. Every change rewrites only
 * the frontmatter block and goes through the note's open session, so the editor shows it and
 * autosave sends it. YAML this cannot rewrite safely stays read-only.
 */
export function PropertiesEditor({ noteId, initial }: { noteId: string; initial: string }) {
  const { colors } = useTheme();
  const edit = useNoteEdit();
  const [md, setMd] = useState(initial);
  // The type picked per property name follows the user across devices (synced preferences).
  const types = usePreferences().templates.propertyTypes;
  const patchPrefs = usePatchPreferences();
  const setPropertyType = (key: string, type: PropType) => patchPrefs.mutate({ templates: { propertyTypes: { ...types, [key]: type } } });
  const [adding, setAdding] = useState(false);
  const props = readProperties(md, types);
  const keys = props.properties.map((p) => p.key);

  const commit = async (change: (text: string) => string, said?: string) => {
    try {
      const next = await edit(noteId, change);
      setMd(next);
      if (said) haptic.tap();
      return true;
    } catch (e) {
      notify("Couldn’t change the property", e instanceof Error ? e.message : undefined);
      return false;
    }
  };
  const setValue = (p: Property, value: PropValue, type = p.type) => commit((text) => setProperty(text, p.key, value, type), `${p.key} updated`);
  const changeType = (p: Property, type: PropType) => {
    setPropertyType(p.key, type);
    void setValue(p, convertValue(p.value, type), type);
  };

  return (
    <KeyboardAwareScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" bottomOffset={space[6]}>
      {!props.editable ? (
        <Text variant="meta" tone="fog" style={styles.pad}>
          This frontmatter uses YAML that can only be changed in the note text.
        </Text>
      ) : null}
      {props.properties.length === 0 && !adding ? (
        <Text tone="slate" style={styles.pad}>
          No properties yet. Properties are typed fields at the top of the note, such as tags, a status or a date.
        </Text>
      ) : null}
      {props.properties.map((p) => (
        <PropertyRow
          key={p.key}
          p={p}
          keys={keys}
          onValue={(v) => void setValue(p, v)}
          onType={(t) => changeType(p, t)}
          onRename={(to) => commit((text) => renameProperty(text, p.key, to), `${p.key} renamed`)}
          onRemove={async () => {
            haptic.warning();
            if (await confirm({ title: `Remove “${p.key}”?`, confirm: "Remove property", danger: true }))
              void commit((text) => removeProperty(text, p.key), `${p.key} removed`);
          }}
        />
      ))}
      {props.editable ? (
        adding ? (
          <AddProperty
            keys={keys}
            onCancel={() => setAdding(false)}
            onAdd={async (key, type) => {
              setPropertyType(key, type);
              if (await commit((text) => setProperty(text, key, type === "list" ? [] : type === "checkbox" ? false : null, type), `${key} added`)) setAdding(false);
            }}
          />
        ) : (
          <Pressable
            onPress={() => setAdding(true)}
            accessibilityRole="button"
            accessibilityLabel="Add property"
            style={({ pressed }) => [styles.addRow, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent" }]}
          >
            <Icon icon={Plus} size={18} tone="accentInk" />
            <Text variant="bodyMedium" tone="accentInk">
              Add property
            </Text>
          </Pressable>
        )
      ) : null}
    </KeyboardAwareScrollView>
  );
}

function PropertyRow({
  p,
  keys,
  onValue,
  onType,
  onRename,
  onRemove,
}: {
  p: Property;
  keys: string[];
  onValue: (v: PropValue) => void;
  onType: (t: PropType) => void;
  onRename: (to: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const { colors, scheme } = useTheme();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(p.key);
  const [error, setError] = useState<string | null>(null);

  if (renaming)
    return (
      <View style={[styles.row, styles.column, { borderBottomColor: colors.rule }]}>
        <Field
          label="Property name"
          value={name}
          autoFocus
          selectTextOnFocus
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(v) => {
            setName(v);
            setError(null);
          }}
          error={error}
          returnKeyType="done"
          onSubmitEditing={async () => {
            const to = name.trim();
            if (to === p.key) return setRenaming(false);
            const problem = keyProblem(to, keys);
            if (problem) return setError(problem);
            if (await onRename(to)) setRenaming(false);
          }}
        />
        <Button label="Cancel" variant="text" onPress={() => setRenaming(false)} />
      </View>
    );

  return (
    <View style={[styles.row, { borderBottomColor: colors.rule }]}>
      <View style={styles.keyCol}>
        <Text variant="label" tone="slate" numberOfLines={2}>
          {p.key}
        </Text>
        <Text variant="meta" tone="fog">
          {TYPE_LABEL[p.type]}
        </Text>
      </View>
      <View style={styles.valueCol}>
        {p.editable ? <ValueEditor p={p} onValue={onValue} /> : <Text variant="code" tone="slate">{p.raw}</Text>}
      </View>
      {p.editable ? (
        <MenuView
          title={p.key}
          themeVariant={scheme}
          actions={[
            { id: "rename", title: "Rename", image: Platform.select({ ios: "pencil", default: undefined }) },
            {
              id: "type",
              title: "Property type",
              subactions: PROP_TYPES.map((t) => ({ id: `type:${t}`, title: TYPE_LABEL[t], state: t === p.type ? ("on" as const) : ("off" as const) })),
            },
            { id: "remove", title: "Remove", attributes: { destructive: true }, image: Platform.select({ ios: "trash", default: undefined }) },
          ]}
          onPressAction={({ nativeEvent }) => {
            const e = nativeEvent.event;
            if (e === "rename") {
              setName(p.key);
              setRenaming(true);
            } else if (e === "remove") onRemove();
            else if (e.startsWith("type:")) {
              const t = e.slice(5) as PropType;
              if (t !== p.type) onType(t);
            }
          }}
        >
          <Pressable accessibilityRole="button" accessibilityLabel={`${p.key} options`} hitSlop={6} style={styles.more}>
            <Icon icon={Ellipsis} size={18} tone="slate" />
          </Pressable>
        </MenuView>
      ) : null}
    </View>
  );
}

function ValueEditor({ p, onValue }: { p: Property; onValue: (v: PropValue) => void }) {
  const { colors } = useTheme();
  if (p.type === "checkbox")
    return (
      <Switch
        value={p.value === true}
        onValueChange={(v) => onValue(v)}
        accessibilityLabel={p.key}
        trackColor={{ true: colors.accent, false: colors.mist }}
        thumbColor={colors.raised}
        style={styles.switch}
      />
    );
  if (p.type === "list") return <ListEditor p={p} onValue={onValue} />;
  const text = p.value === null || p.value === undefined ? "" : String(p.value);
  return <ScalarEditor key={text} p={p} text={text} onValue={onValue} />;
}

/** One text-like value: edits locally, written when the field is left or submitted. */
function ScalarEditor({ p, text, onValue }: { p: Property; text: string; onValue: (v: PropValue) => void }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState(text);
  const [bad, setBad] = useState(false);
  const commit = () => {
    const v = draft.trim();
    if (v === text) return;
    if (!v) return onValue(null);
    if (p.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n)) return setBad(true);
      return onValue(n);
    }
    if ((p.type === "date" || p.type === "datetime") && !fits(p.type, v)) return setBad(true);
    onValue(v);
  };
  const link = p.type === "text" && isUrl(text) ? text : null;
  return (
    <View style={styles.scalar}>
      <TextInput
        value={draft}
        onChangeText={(v) => {
          setDraft(v);
          setBad(false);
        }}
        onBlur={commit}
        onSubmitEditing={commit}
        returnKeyType="done"
        placeholder={PLACEHOLDER[p.type]}
        placeholderTextColor={colors.fog}
        selectionColor={colors.accent}
        keyboardType={p.type === "number" ? "numbers-and-punctuation" : p.type === "text" ? "default" : "numbers-and-punctuation"}
        autoCapitalize={p.type === "text" ? "sentences" : "none"}
        autoCorrect={p.type === "text"}
        accessibilityLabel={p.key}
        accessibilityHint={bad ? (p.type === "number" ? "Enter a number" : `Use the form ${PLACEHOLDER[p.type]}`) : undefined}
        maxFontSizeMultiplier={2}
        style={[styles.input, { color: colors.text, borderColor: bad ? colors.negative : "transparent" }]}
      />
      {link ? (
        <Pressable onPress={() => void Linking.openURL(link)} accessibilityRole="link" accessibilityLabel={`Open ${link}`} hitSlop={8} style={styles.open}>
          <Icon icon={ExternalLink} size={16} tone="accentInk" />
        </Pressable>
      ) : null}
      {bad ? (
        <Text variant="meta" tone="negative" accessibilityRole="alert">
          {p.type === "number" ? "Enter a number." : `Use the form ${PLACEHOLDER[p.type]}.`}
        </Text>
      ) : null}
    </View>
  );
}

/** A list (tags, aliases, any list): chips with remove, and a field to add one. */
function ListEditor({ p, onValue }: { p: Property; onValue: (v: PropValue) => void }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState("");
  const items = Array.isArray(p.value) ? p.value : [];
  const tags = /^tags?$/i.test(p.key);
  const add = () => {
    const v = tags ? draft.trim().replace(/^#/, "") : draft.trim();
    setDraft("");
    if (!v || items.includes(v)) return;
    onValue([...items, v]);
  };
  return (
    <View style={styles.chips}>
      {items.map((it, i) => (
        <Pressable
          key={`${it}-${i}`}
          onPress={() => onValue(items.filter((_, j) => j !== i))}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${it}`}
          style={[styles.chip, { backgroundColor: tags ? colors.markWash : colors.active }]}
        >
          <Text variant="label" tone={tags ? "markInk" : "text"}>
            {tags ? `#${it}` : it}
          </Text>
          <Icon icon={X} size={12} tone={tags ? "markInk" : "slate"} />
        </Pressable>
      ))}
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={add}
        onBlur={add}
        blurOnSubmit={false}
        returnKeyType="done"
        placeholder={tags ? "Add tag" : "Add item"}
        placeholderTextColor={colors.fog}
        selectionColor={colors.accent}
        autoCapitalize="none"
        accessibilityLabel={`Add to ${p.key}`}
        maxFontSizeMultiplier={2}
        style={[styles.chipInput, { color: colors.text }]}
      />
    </View>
  );
}

function AddProperty({ keys, onAdd, onCancel }: { keys: string[]; onAdd: (key: string, type: PropType) => void; onCancel: () => void }) {
  const { colors } = useTheme();
  const [name, setName] = useState("");
  const [type, setType] = useState<PropType>("text");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const k = name.trim();
    const problem = keyProblem(k, keys);
    if (problem) return setError(problem);
    onAdd(k, type);
  };
  return (
    <View style={[styles.add, { borderBottomColor: colors.rule }]}>
      <Field
        label="Property name"
        value={name}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(v) => {
          setName(v);
          setError(null);
          // A list key gets the list type by default, as on the web.
          if (/^(tags?|aliases|cssclasses)$/i.test(v.trim())) setType("list");
        }}
        returnKeyType="done"
        onSubmitEditing={submit}
        error={error}
      />
      <Text variant="label" tone="slate" nativeID="prop-type-label">
        Type
      </Text>
      <View style={styles.types} accessibilityRole="radiogroup" accessibilityLabelledBy="prop-type-label">
        {PROP_TYPES.map((t) => {
          const on = t === type;
          return (
            <Pressable
              key={t}
              onPress={() => setType(t)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.type, { borderColor: on ? colors.accent : colors.controlEdge, backgroundColor: on ? colors.accentWash : "transparent" }]}
            >
              <Text variant="label" tone={on ? "accentInk" : "text"}>
                {TYPE_LABEL[t]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.addActions}>
        <View style={styles.flex}>
          <Button label="Add property" variant="primary" onPress={submit} />
        </View>
        <Button label="Cancel" variant="text" onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: space[2], paddingBottom: space[8] },
  pad: { padding: space[4] },
  row: { flexDirection: "row", alignItems: "flex-start", gap: space[3], paddingLeft: space[4], paddingRight: space[2], paddingVertical: space[2], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  column: { flexDirection: "column", alignItems: "stretch", paddingRight: space[4], gap: space[2], paddingVertical: space[3] },
  keyCol: { width: "30%", paddingTop: space[2], gap: 2 },
  valueCol: { flex: 1, justifyContent: "center", minHeight: touch.min },
  more: { width: touch.min, height: touch.min, alignItems: "center", justifyContent: "center" },
  switch: { alignSelf: "flex-start", marginTop: space[1] },
  scalar: { gap: space[1], flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  input: { flex: 1, minWidth: 120, minHeight: touch.min, fontFamily: fonts.ui, fontSize: 16, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space[2] },
  open: { width: touch.min - 8, height: touch.min, alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space[2], paddingVertical: space[2] },
  chip: { flexDirection: "row", alignItems: "center", gap: space[1], borderRadius: radius.tag, paddingHorizontal: space[2], minHeight: 32 },
  chipInput: { minWidth: 96, flexGrow: 1, minHeight: touch.min, fontFamily: fonts.ui, fontSize: 16 },
  addRow: { flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[4], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  add: { padding: space[4], gap: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  types: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  type: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space[3], minHeight: touch.min - 4, justifyContent: "center" },
  addActions: { flexDirection: "row", alignItems: "center", gap: space[2] },
  flex: { flex: 1 },
});
