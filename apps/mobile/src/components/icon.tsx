import type { LucideIcon } from "lucide-react-native";
import { useTheme } from "@/theme/theme";
import type { Palette } from "@/theme/tokens";

/** Lucide outline icons at 1.5px, the web app's icon set (DESIGN.md, Shapes). Decorative by default. */
export function Icon({ icon: I, size = 20, tone = "slate" }: { icon: LucideIcon; size?: number; tone?: keyof Palette }) {
  const { colors } = useTheme();
  return <I size={size} color={colors[tone]} strokeWidth={1.5} accessibilityElementsHidden importantForAccessibility="no" />;
}
