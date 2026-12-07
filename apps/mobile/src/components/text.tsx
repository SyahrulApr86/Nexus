import { Text as RNText, type TextProps, type TextStyle } from "react-native";
import { type } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Variant = keyof typeof type;
type Tone = "text" | "slate" | "fog" | "accentInk" | "markInk" | "negative" | "onAccent";

export type AppTextProps = TextProps & { variant?: Variant; tone?: Tone };

/**
 * Text in the app's type scale. Font scaling stays on (Dynamic Type, Android font size) with a
 * ceiling so a 200% setting still fits rows; display sizes scale less than body text.
 */
export function Text({ variant = "body", tone = "text", style, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  const t: TextStyle = type[variant];
  const max = variant === "display" || variant === "title" ? 1.4 : 2;
  return <RNText maxFontSizeMultiplier={max} {...rest} style={[t, { color: colors[tone] }, style]} />;
}
