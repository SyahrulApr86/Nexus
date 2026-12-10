/**
 * The six JSON Canvas colour presets (Red, Orange, Yellow, Green, Cyan, Purple), the web's
 * `--canvas-N` and `--canvas-N-wash` tokens (apps/web/src/app/globals.css): a line colour at
 * >= 3:1 on the sheet and a faint card ground. Used by canvas cards and edges and by graph groups.
 */
export type CanvasPreset = "1" | "2" | "3" | "4" | "5" | "6";
type Pair = { edge: string; wash: string };

const light: Record<CanvasPreset, Pair> = {
  "1": { edge: "#c4242a", wash: "#fdecec" },
  "2": { edge: "#c2410c", wash: "#fff0e8" },
  "3": { edge: "#946200", wash: "#fdf5dc" },
  "4": { edge: "#247b50", wash: "#e6f4ec" },
  "5": { edge: "#0e7490", wash: "#e2f4f8" },
  "6": { edge: "#7546b8", wash: "#f2ecfa" },
};

const dark: Record<CanvasPreset, Pair> = {
  "1": { edge: "#ef6a73", wash: "#2a1519" },
  "2": { edge: "#ff8a66", wash: "#2b1b15" },
  "3": { edge: "#d9ad3c", wash: "#262010" },
  "4": { edge: "#3fc07a", wash: "#0f261b" },
  "5": { edge: "#3cb6d3", wash: "#0b232c" },
  "6": { edge: "#b394f0", wash: "#1d1830" },
};

export function canvasPresets(scheme: "dark" | "light") {
  return scheme === "dark" ? dark : light;
}

/** Line and ground colour for a card or connection's `color`: a preset, a custom hex, or none. */
export function canvasColor(color: string | undefined, scheme: "dark" | "light", sheet: string): Pair | null {
  if (!color) return null;
  if (/^[1-6]$/.test(color)) return canvasPresets(scheme)[color as CanvasPreset];
  if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color)) return { edge: color, wash: mix(color, sheet, 0.1) };
  return null;
}

/** `amount` of `a` over `b`, both #rgb or #rrggbb: the web's color-mix(in srgb, a 10%, sheet). */
export function mix(a: string, b: string, amount: number) {
  const rgb = (h: string) => {
    const s = h.replace("#", "");
    const full = s.length === 3 ? s.replace(/./g, (c) => c + c) : s;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  };
  const x = rgb(a);
  const y = rgb(b);
  return `#${x.map((v, i) => Math.round(v * amount + y[i] * (1 - amount)).toString(16).padStart(2, "0")).join("")}`;
}
