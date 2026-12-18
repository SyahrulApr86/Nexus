/**
 * Math in the reading view. The renderer leaves formulas as `code.math-inline` and
 * `code.math-display`; KaTeX and its stylesheet load only when a note has one.
 * trust is off, so \href, \url and the \html* commands stay disabled.
 */

type Katex = (typeof import("katex"))["default"];

let loading: Promise<Katex> | null = null;

/**
 * Host settings. The web app loads KaTeX's stylesheet (its fonts are bundled by Next.js); the
 * mobile editor draws MathML instead, which the WebView renders natively without that stylesheet
 * (Metro cannot bundle the fonts it points to).
 */
export type MathSettings = { output?: "html" | "mathml" | "htmlAndMathml"; loadStyles?: () => Promise<unknown> };
let settings: MathSettings = {};

export function configureMath(next: MathSettings) {
  settings = next;
}

const OPTIONS = { trust: false, strict: "warn", throwOnError: false, maxSize: 20, maxExpand: 500, errorColor: "var(--negative)" } as const;

export async function renderMath(root: HTMLElement, signal: { cancelled: boolean }): Promise<void> {
  const nodes = [...root.querySelectorAll<HTMLElement>("code.math-inline, code.math-display")];
  if (!nodes.length) return;
  loading ??= Promise.all([import("katex"), settings.loadStyles?.()]).then(([m]) => m.default);
  let katex: Katex;
  try {
    katex = await loading;
  } catch {
    loading = null;
    return; // the formulas stay readable as source
  }
  if (signal.cancelled) return;
  for (const code of nodes) {
    if (!code.isConnected) continue;
    const display = code.classList.contains("math-display");
    const out = document.createElement(display ? "div" : "span");
    out.className = display ? "math math-block" : "math";
    try {
      katex.render(code.textContent ?? "", out, { ...OPTIONS, displayMode: display, ...(settings.output ? { output: settings.output } : {}) });
    } catch {
      continue;
    }
    const target = display && code.parentElement?.tagName === "PRE" ? code.parentElement : code;
    target.replaceWith(out);
  }
}
