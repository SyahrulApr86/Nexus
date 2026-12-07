// Moved to @nexus/editor (packages/editor), shared with the mobile editor. The web app draws
// KaTeX's HTML, so it loads KaTeX's stylesheet (and its fonts) with the library.
import { configureMath } from "@nexus/editor/markdown/math-client";

configureMath({ loadStyles: () => import("katex/dist/katex.min.css") });

export * from "@nexus/editor/markdown/math-client";
