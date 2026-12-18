// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- consumers compile this package from source
/// <reference path="./plantuml.d.ts" />
type Engine = typeof import("@plantuml/core");

let loading: Promise<Engine> | undefined;
const cache = new Map<string, string>();
let cachedBytes = 0;
let sequence = 0;

function loadEngine() {
  return (loading ??= Promise.all([
    import("@plantuml/core"),
    import("@viz-js/viz"),
    import("@plantuml/core/themes.js"),
  ]).then(([engine, viz]) => {
    const globals = globalThis as typeof globalThis & {
      PLANTUML_VIZ?: typeof viz;
      PLANTUML_FILE_LOADER?: (path: string, from: string | null, ok: unknown, fail: (message: string) => void) => void;
      PLANTUML_STDLIB_LOADER?: (path: string, ok: () => void, fail: (message: string) => void) => void;
    };
    globals.PLANTUML_VIZ = viz;
    globals.PLANTUML_FILE_LOADER = (_path, _from, _ok, fail) => fail("External includes are disabled");
    globals.PLANTUML_STDLIB_LOADER = (path, ok, fail) => {
      const asset = path === "emoji.js" ? import("@plantuml/core/emoji.js")
        : path === "openiconic.js" ? import("@plantuml/core/openiconic.js") : null;
      if (asset) void asset.then(ok, () => fail("Could not load bundled assets"));
      else fail("External libraries are disabled");
    };
    return engine;
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  }));
}

async function diagram(source: string, dark: boolean) {
  if (source.length > 32_768) throw new Error("Diagram is too large");
  const key = `${dark}\u0000${source}`;
  const saved = cache.get(key);
  if (saved) return saved;
  const text = /^\s*@start\w+/im.test(source) ? source : `@startuml\n${source}\n@enduml`;
  const engine = await loadEngine();
  const svg = await new Promise<string>((resolve, reject) => {
    engine.renderToString(text.split(/\r?\n/), resolve, (message) => reject(new Error(message)), { dark, maxSvgSize: 4096 });
  });
  if (!/<svg\b/i.test(svg) || svg.length > 2_000_000) throw new Error("Invalid or oversized diagram");
  // The result is displayed as an image, so SVG links, scripts and external references are inert.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  while (cache.size && (cache.size >= 32 || cachedBytes + url.length > 16_000_000)) {
    const oldest = cache.keys().next().value!;
    cachedBytes -= cache.get(oldest)!.length;
    cache.delete(oldest);
  }
  if (!cache.has(key)) {
    cachedBytes += url.length;
    cache.set(key, url);
  }
  return url;
}

export const PLANTUML_SELECTOR = 'pre > code:is([class~="language-plantuml" i], [class~="language-puml" i])';

export async function renderPlantUml(root: HTMLElement, signal: { cancelled: boolean }): Promise<void> {
  const dark = getComputedStyle(document.documentElement).colorScheme === "dark";
  for (const code of root.querySelectorAll<HTMLElement>(PLANTUML_SELECTOR)) {
    const pre = code.parentElement!;
    let host = pre.previousElementSibling as HTMLElement | null;
    if (!host?.classList.contains("plantuml-diagram")) {
      host = document.createElement("div");
      host.className = "plantuml-diagram";
      pre.before(host);
    }
    try {
      const url = await diagram(code.textContent ?? "", dark);
      if (signal.cancelled || !pre.isConnected) return;
      if (!pre.id) pre.id = `nexus-plantuml-source-${++sequence}`;
      const img = document.createElement("img");
      img.alt = "PlantUML diagram";
      img.src = url;
      await img.decode();
      if (signal.cancelled || !pre.isConnected) return;
      host.dataset.diagramLabel = "PlantUML diagram";
      host.setAttribute("role", "button");
      host.tabIndex = 0;
      host.setAttribute("aria-haspopup", "dialog");
      host.setAttribute("aria-label", "PlantUML diagram, open zoomed view");
      host.setAttribute("aria-describedby", pre.id);
      host.replaceChildren(img);
      pre.hidden = true;
    } catch (error) {
      if (signal.cancelled || !pre.isConnected) return;
      host.removeAttribute("role");
      host.removeAttribute("tabindex");
      host.removeAttribute("aria-haspopup");
      host.removeAttribute("aria-label");
      delete host.dataset.diagramLabel;
      const message = document.createElement("p");
      message.className = "plantuml-error";
      message.textContent = `Couldn’t draw this diagram: ${error instanceof Error ? error.message.slice(0, 180) : "Unknown error"}`;
      host.replaceChildren(message);
      pre.hidden = false;
    }
  }
}
