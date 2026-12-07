/**
 * Design tokens from DESIGN.md (the single source of truth for both apps). Dark is the showcase;
 * light keeps the same roles. Contrast notes are DESIGN.md's: text, slate and fog are all >= 4.5:1
 * on every ground, control-edge >= 3:1.
 */

export type Palette = {
  frame: string;
  sheet: string;
  raised: string;
  hover: string;
  active: string;
  hairline: string;
  rule: string;
  mist: string;
  controlEdge: string;
  text: string;
  slate: string;
  fog: string;
  accent: string;
  accentInk: string;
  accentLine: string;
  accentWash: string;
  onAccent: string;
  markInk: string;
  markWash: string;
  highlight: string;
  negative: string;
  positive: string;
  scrim: string;
};

export const dark: Palette = {
  frame: "#02070a",
  sheet: "#070f15",
  raised: "#0c161e",
  hover: "#101c26",
  active: "#15232e",
  hairline: "#18252f",
  rule: "#111c25",
  mist: "#2c3c49",
  controlEdge: "#55697b",
  text: "#e9eef2",
  slate: "#a2b0bc",
  fog: "#8796a3",
  accent: "#0297de",
  accentInk: "#3fb2ee",
  accentLine: "#0297de",
  accentWash: "#0a2537",
  onAccent: "#02070a",
  markInk: "#ff8f6e",
  markWash: "#2b1913",
  highlight: "#55291b",
  negative: "#f0707a",
  positive: "#3fc07a",
  scrim: "rgba(2, 7, 10, 0.6)",
};

export const light: Palette = {
  frame: "#eef1f5",
  sheet: "#ffffff",
  raised: "#ffffff",
  hover: "#e5eaf0",
  active: "#dde4eb",
  hairline: "#d9dfe6",
  rule: "#e8ecf0",
  mist: "#b1b7c3",
  controlEdge: "#7a8494",
  text: "#02070a",
  slate: "#47505d",
  fog: "#59636f",
  accent: "#0297de",
  accentInk: "#01669a",
  accentLine: "#01669a",
  accentWash: "#e0f2fb",
  onAccent: "#02070a",
  markInk: "#b02a04",
  markWash: "#ffe8df",
  highlight: "#ffd6c7",
  negative: "#c4242a",
  positive: "#247b50",
  scrim: "rgba(2, 7, 10, 0.32)",
};

/**
 * Font families as embedded by the expo-font config plugin. Files are named after their PostScript
 * names, so the same family string works on iOS (PostScript name) and Android (file name).
 */
export const fonts = {
  ui: "HankenGrotesk-Regular",
  uiMedium: "HankenGrotesk-Medium",
  uiSemiBold: "HankenGrotesk-SemiBold",
  note: "Literata-Regular",
  noteItalic: "Literata-Italic",
  noteSemiBold: "Literata-SemiBold",
  code: "JetBrainsMono-Regular",
} as const;

/** 4px grid. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48 } as const;

export const radius = { tag: 2, key: 4, control: 6, panel: 8 } as const;

/** Minimum touch target (Apple HIG 44pt, Material 48dp: rows use 48 on Android). */
export const touch = { min: 44, row: 52 } as const;

/**
 * Type scale. Phone sizes from DESIGN.md (display 30/36, note body 17/1.7); interface text is set a
 * step larger than desktop chrome (13 there, 15 here) because a phone is held further than 13px
 * reads comfortably. Nothing under 12.
 */
export const type = {
  display: { fontFamily: fonts.uiMedium, fontSize: 30, lineHeight: 36, letterSpacing: -1 },
  title: { fontFamily: fonts.uiMedium, fontSize: 22, lineHeight: 28, letterSpacing: -0.6 },
  heading: { fontFamily: fonts.uiSemiBold, fontSize: 17, lineHeight: 22, letterSpacing: -0.2 },
  body: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 20 },
  bodyMedium: { fontFamily: fonts.uiMedium, fontSize: 15, lineHeight: 20 },
  label: { fontFamily: fonts.uiMedium, fontSize: 13, lineHeight: 18 },
  meta: { fontFamily: fonts.ui, fontSize: 12, lineHeight: 16 },
  note: { fontFamily: fonts.note, fontSize: 17, lineHeight: 29 },
  code: { fontFamily: fonts.code, fontSize: 14, lineHeight: 20 },
} as const;

/** Motion: feedback only, 200ms, and none at all under reduced motion (DESIGN.md). */
export const motion = { short: 120, base: 200 } as const;
