import { X } from "lucide-react-native";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { notices, useNotice } from "@/lib/notices";
import { radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { IconButton } from "./icon-button";
import { Text } from "./text";

/** Long enough to read two lines; the close button is there for anyone who wants it gone sooner. */
const SHOW_MS = 8000;

/**
 * Background notices (the outbox replay's) as a toast above the tab bar: one at a time, read out by
 * screen readers, gone after a while or with the close button. Nothing here needs an answer.
 */
export function NoticeToast() {
  const notice = useNotice();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notices.dismiss(notice.id), SHOW_MS);
    return () => clearTimeout(t);
  }, [notice]);

  if (!notice) return null;
  return (
    <View pointerEvents="box-none" style={[styles.host, { bottom: insets.bottom + 72 }]}>
      <Animated.View
        key={notice.id}
        entering={FadeInDown.duration(200)}
        exiting={FadeOutDown.duration(120)}
        style={[styles.toast, { backgroundColor: colors.raised, borderColor: colors.controlEdge }]}
      >
        <Text variant="meta" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.text}>
          {notice.message}
        </Text>
        <IconButton label="Dismiss" icon={X} onPress={() => notices.dismiss(notice.id)} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", left: space[4], right: space[4], alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    maxWidth: 560,
    width: "100%",
    paddingLeft: space[4],
    borderRadius: radius.panel,
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, paddingVertical: space[3] },
});
