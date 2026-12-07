import { memo } from "react";
import { StyleSheet } from "react-native";
import { snippetSegments } from "@/lib/snippet";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

/** A search snippet with matches in orange ink on the highlight wash (DESIGN.md: orange marks search hits). */
export const SnippetText = memo(function SnippetText({ snippet }: { snippet: string }) {
  const { colors } = useTheme();
  const segments = snippetSegments(snippet);
  if (!segments.length) return null;
  return (
    <Text tone="slate" numberOfLines={3} style={styles.text}>
      {segments.map((s, i) =>
        s.mark ? (
          <Text key={i} tone="markInk" style={[styles.text, { backgroundColor: colors.markWash }]}>
            {s.text}
          </Text>
        ) : (
          s.text
        ),
      )}
    </Text>
  );
});

const styles = StyleSheet.create({ text: { fontSize: 14, lineHeight: 20 } });
