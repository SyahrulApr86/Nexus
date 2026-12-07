import type { ComponentRef, Ref } from "react";
import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

export type FieldRef = ComponentRef<typeof TextInput>;
type Props = TextInputProps & { label: string; error?: string | null; ref?: Ref<FieldRef> };

/** A labelled text field: label above, control edge (>= 3:1), error text tied to the field for screen readers. */
export function Field({ label, error, style, ref, ...rest }: Props) {
  const { colors } = useTheme();
  return (
    <View style={styles.wrap}>
      <Text variant="label" tone="slate" nativeID={`${label}-label`}>
        {label}
      </Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        accessibilityLabelledBy={`${label}-label`}
        placeholderTextColor={colors.fog}
        selectionColor={colors.accent}
        maxFontSizeMultiplier={2}
        style={[
          styles.input,
          { color: colors.text, borderColor: error ? colors.negative : colors.controlEdge, backgroundColor: colors.sheet },
          style,
        ]}
        {...rest}
      />
      {error ? (
        <Text variant="meta" tone="negative" accessibilityLiveRegion="polite" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[2] },
  input: {
    minHeight: touch.min + 4,
    paddingHorizontal: space[3],
    borderRadius: radius.control,
    borderWidth: 1,
    fontFamily: fonts.ui,
    fontSize: 16,
  },
});
