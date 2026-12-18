export type DiagramZoomOptions = {
  onEditSource?: (source: string) => void;
};

export type DiagramZoomHandle = () => void;

const HOST_SELECTOR = ".mermaid-diagram, .plantuml-diagram";
const MIN_SCALE = 0.01;
const MAX_SCALE = 8;
const STEP = 1.25;

function sourceOf(host: HTMLElement): string {
  const pre = host.nextElementSibling;
  if (!(pre instanceof HTMLElement) || pre.tagName !== "PRE") return "";
  const text = pre.querySelector("code")?.textContent ?? pre.textContent ?? "";
  return text.replace(/\n$/, "");
}

function hostAt(target: EventTarget | null, root: HTMLElement): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const host = target.closest<HTMLElement>(HOST_SELECTOR);
  if (!host || !root.contains(host)) return null;
  if (!host.querySelector("svg, img")) return null;
  return host;
}

export function openDiagramZoom(host: HTMLElement, options: DiagramZoomOptions = {}): void {
  const svg = host.querySelector<SVGSVGElement>("svg");
  const srcImg = svg ? null : host.querySelector<HTMLImageElement>("img");
  if (!svg && !srcImg) return;

  const source = sourceOf(host);
  const label = host.dataset.diagramLabel || host.getAttribute("aria-label") || srcImg?.getAttribute("alt") || "Diagram";

  const dialog = document.createElement("dialog");
  dialog.className = "diagram-zoom";
  dialog.setAttribute("aria-label", `${label}, zoomed view`);
  dialog.innerHTML = `
    <div class="diagram-zoom-frame">
      <div class="diagram-zoom-bar">
        <span class="diagram-zoom-title"></span>
        <div class="diagram-zoom-controls">
          <button type="button" class="diagram-zoom-btn" data-zoom-out aria-label="Zoom out">−</button>
          <span class="diagram-zoom-level" aria-live="polite"></span>
          <button type="button" class="diagram-zoom-btn" data-zoom-in aria-label="Zoom in">+</button>
          <button type="button" class="diagram-zoom-btn" data-zoom-fit>Fit</button>
          <button type="button" class="diagram-zoom-btn" data-zoom-source>Source</button>
          <button type="button" class="diagram-zoom-btn diagram-zoom-edit" data-zoom-edit hidden>Edit source</button>
        </div>
        <button type="button" class="diagram-zoom-btn diagram-zoom-close" data-zoom-close aria-label="Close diagram">×</button>
      </div>
      <div class="diagram-zoom-stage" tabindex="0">
        <div class="diagram-zoom-canvas"></div>
      </div>
    </div>`;

  const title = dialog.querySelector<HTMLElement>(".diagram-zoom-title")!;
  title.textContent = label;
  const stage = dialog.querySelector<HTMLElement>(".diagram-zoom-stage")!;
  const canvas = dialog.querySelector<HTMLElement>(".diagram-zoom-canvas")!;
  const zoomIn = dialog.querySelector<HTMLButtonElement>("[data-zoom-in]")!;
  const zoomOut = dialog.querySelector<HTMLButtonElement>("[data-zoom-out]")!;
  const fitButton = dialog.querySelector<HTMLButtonElement>("[data-zoom-fit]")!;
  const sourceButton = dialog.querySelector<HTMLButtonElement>("[data-zoom-source]")!;
  const editButton = dialog.querySelector<HTMLButtonElement>("[data-zoom-edit]")!;
  const closeButton = dialog.querySelector<HTMLButtonElement>("[data-zoom-close]")!;
  const level = dialog.querySelector<HTMLElement>(".diagram-zoom-level")!;

  let baseWidth: number;
  let baseHeight: number;
  if (svg) {
    const box = svg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    if (box && box.length === 4 && box[2] > 0 && box[3] > 0) {
      baseWidth = box[2];
      baseHeight = box[3];
    } else {
      const rect = svg.getBoundingClientRect();
      baseWidth = rect.width || 640;
      baseHeight = rect.height || 480;
    }
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute("width");
    clone.removeAttribute("height");
    clone.style.maxWidth = "none";
    clone.style.width = "100%";
    clone.style.height = "100%";
    clone.style.display = "block";
    canvas.append(clone);
  } else if (srcImg) {
    baseWidth = srcImg.naturalWidth || srcImg.width || 640;
    baseHeight = srcImg.naturalHeight || srcImg.height || 480;
    const copy = document.createElement("img");
    copy.src = srcImg.currentSrc || srcImg.src;
    copy.alt = srcImg.alt;
    copy.draggable = false;
    canvas.append(copy);
  } else {
    return;
  }

  const sourcePre = document.createElement("pre");
  sourcePre.className = "diagram-zoom-source";
  sourcePre.hidden = true;
  const sourceCode = document.createElement("code");
  sourceCode.textContent = source;
  sourcePre.append(sourceCode);
  stage.append(sourcePre);

  if (options.onEditSource) editButton.hidden = false;

  let scale = 1;
  let fitMode = true;
  let showingSource = false;
  let editRequested = false;

  const fitScale = () => {
    const style = getComputedStyle(stage);
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const width = Math.max(1, stage.clientWidth - padX);
    const height = Math.max(1, stage.clientHeight - padY);
    return Math.min(1, width / baseWidth, height / baseHeight);
  };

  const apply = () => {
    canvas.style.width = `${baseWidth * scale}px`;
    canvas.style.height = `${baseHeight * scale}px`;
    level.textContent = `${Math.round(scale * 100)}%`;
    zoomOut.disabled = showingSource || scale <= MIN_SCALE + 1e-6;
    zoomIn.disabled = showingSource || scale >= MAX_SCALE - 1e-6;
    fitButton.disabled = showingSource;
  };

  const setScale = (next: number, keepFit: boolean) => {
    fitMode = keepFit;
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    apply();
  };

  const fit = () => {
    fitMode = true;
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, fitScale()));
    apply();
  };

  const showSource = (show: boolean) => {
    showingSource = show;
    sourcePre.hidden = !show;
    canvas.hidden = show;
    sourceButton.textContent = show ? "Diagram" : "Source";
    apply();
  };

  zoomIn.addEventListener("click", () => setScale(scale * STEP, false));
  zoomOut.addEventListener("click", () => setScale(scale / STEP, false));
  fitButton.addEventListener("click", fit);
  sourceButton.addEventListener("click", () => showSource(!showingSource));
  editButton.addEventListener("click", () => {
    editRequested = true;
    dialog.close();
  });
  closeButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });

  const onWheel = (event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey) || showingSource) return;
    event.preventDefault();
    setScale(scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1), false);
  };
  stage.addEventListener("wheel", onWheel, { passive: false });

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => {
      if (!fitMode || showingSource) return;
      scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, fitScale()));
      apply();
    });
    observer.observe(stage);
  }

  dialog.addEventListener("close", () => {
    observer?.disconnect();
    stage.removeEventListener("wheel", onWheel);
    dialog.remove();
    if (editRequested) options.onEditSource?.(source);
  });

  document.body.append(dialog);
  dialog.showModal();
  dialog.focus();
  fit();
  requestAnimationFrame(() => {
    if (dialog.open && fitMode && !showingSource) fit();
  });
}

export function attachDiagramZoom(root: HTMLElement, options: DiagramZoomOptions = {}): DiagramZoomHandle {
  const onClick = (event: MouseEvent) => {
    const host = hostAt(event.target, root);
    if (!host) return;
    if (event.target instanceof Element && event.target.closest("a")) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    openDiagramZoom(host, options);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const host = hostAt(event.target, root);
    if (!host) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    openDiagramZoom(host, options);
  };
  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKeyDown);
  return () => {
    root.removeEventListener("click", onClick);
    root.removeEventListener("keydown", onKeyDown);
  };
}
