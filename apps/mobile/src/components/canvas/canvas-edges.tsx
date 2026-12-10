import { arrowHead, type PlacedEdge, type Rect } from "@nexus/core/canvas";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { G, Path, Polygon } from "react-native-svg";
import { Text } from "@/components/text";
import { canvasColor } from "@/theme/canvas-colors";
import { radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * The connections, under the cards: one SVG sized to the canvas's bounds (so nothing is clipped),
 * curves from @nexus/core's geometry, arrowheads per end. Decorative to screen readers; each
 * connection's knob (below) carries its name and is how it is selected.
 */
export const CanvasEdges = memo(function CanvasEdges({ edges, bounds, selected }: { edges: PlacedEdge[]; bounds: Rect; selected: ReadonlySet<string> }) {
  const { colors, scheme } = useTheme();
  const pad = 40;
  const x = bounds.x - pad;
  const y = bounds.y - pad;
  return (
    <Svg
      style={[styles.abs, { left: x, top: y }]}
      width={bounds.width + pad * 2}
      height={bounds.height + pad * 2}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <G transform={`translate(${-x}, ${-y})`}>
        {edges.map(({ edge, geo }) => {
          const on = selected.has(edge.id);
          const color = on ? colors.accent : (canvasColor(edge.color, scheme, colors.sheet)?.edge ?? colors.controlEdge);
          const toEnd = edge.toEnd ?? "arrow";
          const fromEnd = edge.fromEnd ?? "none";
          return (
            <G key={edge.id}>
              <Path d={geo.d} stroke={color} strokeWidth={on ? 3 : 2} fill="none" strokeLinecap="round" />
              {toEnd === "arrow" ? <Polygon points={arrowHead(geo.to, geo.c2, 12)} fill={color} /> : null}
              {fromEnd === "arrow" ? <Polygon points={arrowHead(geo.from, geo.c1, 12)} fill={color} /> : null}
            </G>
          );
        })}
      </G>
    </Svg>
  );
});

/** A connection's handle at its midpoint: its label when it has one, else a small dot. */
export const EdgeKnobs = memo(function EdgeKnobs({
  edges,
  selected,
  onTap,
}: {
  edges: PlacedEdge[];
  selected: ReadonlySet<string>;
  onTap: (id: string) => void;
}) {
  const { colors, scheme } = useTheme();
  return (
    <>
      {edges.map(({ edge, geo, from, to }) => {
        const on = selected.has(edge.id);
        const color = canvasColor(edge.color, scheme, colors.sheet)?.edge ?? colors.controlEdge;
        return (
          <Pressable
            key={edge.id}
            onPress={() => onTap(edge.id)}
            accessibilityRole="button"
            accessibilityLabel={`Connection from ${from} to ${to}${edge.label ? `, ${edge.label}` : ""}`}
            accessibilityState={{ selected: on }}
            hitSlop={8}
            style={[styles.knobHit, { left: geo.mid.x - 22, top: geo.mid.y - 22 }]}
          >
            {edge.label ? (
              <View style={[styles.label, { backgroundColor: colors.sheet, borderColor: on ? colors.accent : color }]}>
                <Text variant="label" tone={on ? "accentInk" : "slate"} numberOfLines={2}>
                  {edge.label}
                </Text>
              </View>
            ) : (
              <View style={[styles.dot, { backgroundColor: on ? colors.accent : colors.sheet, borderColor: on ? colors.accent : color }]} />
            )}
          </Pressable>
        );
      })}
    </>
  );
});

const styles = StyleSheet.create({
  abs: { position: "absolute" },
  knobHit: { position: "absolute", width: 44, height: 44, alignItems: "center", justifyContent: "center", overflow: "visible" },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  label: { position: "absolute", minWidth: 44, maxWidth: 220, paddingHorizontal: space[2], paddingVertical: 2, borderRadius: radius.key, borderWidth: 1, alignItems: "center" },
});
