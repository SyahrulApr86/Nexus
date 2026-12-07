import { createContext, use, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { prefs } from "@/lib/prefs";
import { dark, light, type Palette } from "./tokens";

export type ThemeChoice = "system" | "dark" | "light";
const KEY = "nexus.theme";

type ThemeValue = {
  colors: Palette;
  scheme: "dark" | "light";
  choice: ThemeChoice;
  setChoice: (c: ThemeChoice) => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

function readChoice(): ThemeChoice {
  const v = prefs.get(KEY);
  return v === "dark" || v === "light" ? v : "system";
}

/** Light and dark follow the system unless the user picked one in Settings (the same three choices as the web app). */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [choice, setChoiceState] = useState<ThemeChoice>(readChoice);
  const scheme = choice === "system" ? (system === "light" ? "light" : "dark") : choice;
  const value = useMemo<ThemeValue>(
    () => ({
      colors: scheme === "dark" ? dark : light,
      scheme,
      choice,
      setChoice: (c) => {
        prefs.set(KEY, c === "system" ? null : c);
        setChoiceState(c);
      },
    }),
    [scheme, choice],
  );
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme(): ThemeValue {
  const v = use(ThemeContext);
  if (!v) throw new Error("useTheme outside ThemeProvider");
  return v;
}
