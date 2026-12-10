import type { Ref } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import type { GraphCanvasHandle } from "./graph-canvas";

/**
 * The web target is for layout checks only and does not load Skia's CanvasKit: the graph screen
 * shows this note in place of the drawing, and its list view works as on the phone.
 */
export function GraphCanvas(_: { ref?: Ref<GraphCanvasHandle> } & Record<string, unknown>) {
  return (
    <View style={styles.wrap}>
      <Text tone="slate">The graph is drawn in the iOS and Android app. Use Show as list here.</Text>
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 } });
