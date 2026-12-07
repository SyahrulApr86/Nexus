import type { LucideIcon } from "lucide-react-native";
import { View } from "react-native";
import { useTheme } from "@/theme/theme";
import type { Palette } from "@/theme/tokens";

/** Lucide outline icons at 1.5px, the web app's icon set (DESIGN.md, Shapes). Decorative: hidden from screen readers. */
export function Icon({ icon: I, size = 20, tone = "slate" }: { icon: LucideIcon; size?: number; tone?: keyof Palette }) {
  const { colors } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <I size={size} color={colors[tone]} strokeWidth={1.5} />
    </View>
  );
}
