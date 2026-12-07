import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Switch, TextInput, View, type ScrollViewProps, type TextInputProps } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { fonts, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { SettingsRow } from "./settings-row";
import { Text } from "./text";

/* Rows for settings screens, used inside <Section>: a switch, an inline text field, a radio group. */

/** The scrolling page every settings screen sits in. */
export function SettingsPage({ children, keyboard, ...rest }: ScrollViewProps & { keyboard?: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  const style = { backgroundColor: colors.frame };
  if (keyboard)
    return (
      <KeyboardAwareScrollView
        style={style}
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        bottomOffset={space[6]}
        {...rest}
      >
        {children}
      </KeyboardAwareScrollView>
    );
  return (
    <ScrollView style={style} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic" {...rest}>
      {children}
    </ScrollView>
  );
}

export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  last,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.row, !last && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}
      accessible
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => onChange(!value)}
    >
      <View style={styles.text}>
        <Text variant="body">{label}</Text>
        {hint ? (
          <Text variant="meta" tone="fog">
            {hint}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.mist }}
        thumbColor={colors.text}
        ios_backgroundColor={colors.mist}
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );
}

/**
 * A text setting edited in place. The value is committed when the field loses focus or Return is
 * pressed, not on every keystroke, so a half-typed folder never reaches the server.
 */
export function TextRow({
  label,
  value,
  onCommit,
  hint,
  last,
  ...input
}: Omit<TextInputProps, "value" | "onChangeText"> & {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  hint?: string;
  last?: boolean;
}) {
  const { colors } = useTheme();
  // While the field has focus it shows the draft; otherwise the current value, so a change from the
  // server (or another device) shows up unless the person is typing.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
  };
  return (
    <View style={[styles.field, !last && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}>
      <Text variant="label" tone="slate" nativeID={`setting-${label}`}>
        {label}
      </Text>
      <TextInput
        value={shown}
        onChangeText={setDraft}
        onFocus={() => setDraft(value)}
        onBlur={() => {
          commit();
          setDraft(null);
        }}
        onSubmitEditing={commit}
        returnKeyType="done"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
        accessibilityLabelledBy={`setting-${label}`}
        accessibilityHint={hint}
        placeholderTextColor={colors.fog}
        selectionColor={colors.accent}
        maxFontSizeMultiplier={2}
        style={[styles.input, { color: colors.text }]}
        {...input}
      />
      {hint ? (
        <Text variant="meta" tone="fog">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** One choice of several, as radio rows with a check on the picked one. */
export function RadioRows<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <>
      {options.map((o, i) => (
        <SettingsRow
          key={o.id}
          label={o.label}
          value={o.hint}
          role="radio"
          checked={value === o.id}
          onPress={() => value !== o.id && onChange(o.id)}
          last={i === options.length - 1}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: space[4], gap: space[6], paddingBottom: space[12] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4], paddingVertical: space[2] },
  text: { flex: 1, gap: 2 },
  field: { paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: space[3], gap: space[1] },
  input: { minHeight: touch.min - 8, fontFamily: fonts.ui, fontSize: 16, paddingVertical: space[1] },
});
