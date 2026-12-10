import { ScrollView, StyleSheet } from "react-native";
import { Section, SettingsRow } from "@/components/settings-row";
import { HOTKEYS } from "@/editor/hotkeys";
import { space } from "@/theme/tokens";

/** The web's app shortcuts that work with a hardware keyboard while a note is open. */
export default function Hotkeys() {
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <Section
        title="While a note is open"
        footer="Mod is Ctrl, or ⌘ on an iPad keyboard. Editing keys (bold, lists, undo, find) work as in the web editor."
      >
        {HOTKEYS.map((h, i) => (
          <SettingsRow key={h.action} label={h.label} value={h.keys} last={i === HOTKEYS.length - 1} />
        ))}
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { paddingBottom: space[8] } });
