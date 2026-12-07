import { useFonts } from "expo-font";

/** The web build has no embedded fonts: load the same files at runtime. */
export function useAppFonts() {
  const [loaded, error] = useFonts({
    "HankenGrotesk-Regular": require("../../assets/fonts/HankenGrotesk-Regular.ttf"),
    "HankenGrotesk-Medium": require("../../assets/fonts/HankenGrotesk-Medium.ttf"),
    "HankenGrotesk-SemiBold": require("../../assets/fonts/HankenGrotesk-SemiBold.ttf"),
    "Literata-Regular": require("../../assets/fonts/Literata-Regular.ttf"),
    "Literata-Italic": require("../../assets/fonts/Literata-Italic.ttf"),
    "Literata-SemiBold": require("../../assets/fonts/Literata-SemiBold.ttf"),
    "JetBrainsMono-Regular": require("../../assets/fonts/JetBrainsMono-Regular.ttf"),
  });
  return loaded || !!error;
}
