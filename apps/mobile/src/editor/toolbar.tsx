import { Bold, CheckSquare, ChevronDown, Hash, Heading, IndentDecrease, IndentIncrease, Italic, Link2, List, Redo2, Undo2, type LucideIcon } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { Icon } from "@/components/icon";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import type { EditorCommand } from "./bridge";

type Tool = { label: string; icon: LucideIcon; command: EditorCommand };

const TOOLS: Tool[] = [
  { label: "Link to a note", icon: Link2, command: { type: "wrap", before: "[[", after: "]]" } },
  { label: "Tag", icon: Hash, command: { type: "insert", text: "#" } },
  { label: "Bold", icon: Bold, command: { type: "wrap", before: "**", after: "**" } },
  { label: "Italic", icon: Italic, command: { type: "wrap", before: "*", after: "*" } },
  { label: "Heading", icon: Heading, command: { type: "linePrefix", prefix: "## " } },
  { label: "Bulleted list", icon: List, command: { type: "linePrefix", prefix: "- " } },
  { label: "Task", icon: CheckSquare, command: { type: "linePrefix", prefix: "- [ ] " } },
  { label: "Indent", icon: IndentIncrease, command: { type: "indent" } },
  { label: "Outdent", icon: IndentDecrease, command: { type: "outdent" } },
  { label: "Undo", icon: Undo2, command: { type: "undo" } },
  { label: "Redo", icon: Redo2, command: { type: "redo" } },
];

/**
 * The markdown toolbar that rides on top of the keyboard (native, not inside the WebView, so it
 * moves with the keyboard frame by frame). Shown only while the editor has focus.
 */
export function EditorToolbar({ visible, onCommand }: { visible: boolean; onCommand: (c: EditorCommand) => void }) {
  const { colors } = useTheme();
  if (!visible) return null;
  return (
    <KeyboardStickyView style={styles.sticky}>
      <View style={[styles.bar, { backgroundColor: colors.raised, borderTopColor: colors.mist }]} accessibilityRole="toolbar">
        <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tools}>
          {TOOLS.map((tool) => (
            <ToolButton
              key={tool.label}
              tool={tool}
              onPress={() => {
                haptic.tap();
                onCommand(tool.command);
              }}
            />
          ))}
        </ScrollView>
        <View style={[styles.divider, { backgroundColor: colors.hairline }]} />
        <ToolButton tool={{ label: "Hide keyboard", icon: ChevronDown, command: { type: "blur" } }} onPress={() => onCommand({ type: "blur" })} />
      </View>
    </KeyboardStickyView>
  );
}

function ToolButton({ tool, onPress }: { tool: Tool; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={tool.label}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: colors.active }]}
    >
      <Icon icon={tool.icon} size={20} tone="text" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sticky: { position: "absolute", left: 0, right: 0, bottom: 0 },
  bar: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, minHeight: touch.min + 4 },
  tools: { paddingHorizontal: space[1], alignItems: "center" },
  button: { width: touch.min, height: touch.min, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  divider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch", marginVertical: space[2] },
});
