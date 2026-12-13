/**
 * Live Preview for image embeds: `![[photo.png]]`, `![[photo.png|300]]`, `![[photo.png|300x200]]`
 * and `![alt](photo.png)` show the image itself, resolved with the same lookup as the reading
 * view. Off the caret's lines the source is replaced by the image; on them the source stays
 * editable and the image follows it, so the line does not jump while you type.
 * Images from other sites (`![alt](https://…)`) show the same way when the lookup resolves them
 * (../markdown/remote-images.ts); one that cannot be loaded goes back to its source.
 * Other attachment kinds, code and frontmatter stay as source.
 */
import { StateEffect, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { attachmentUrl, kindOf, splitSize, type AttachmentLookup } from "../markdown/attachments";
import { remoteImageHref } from "../markdown/remote-images";
import { frontmatterEnd } from "../live-preview";
import { baseName } from "./model";

/** Dispatch when the lookup changed (an upload finished, a file was deleted). */
export const refreshImages = StateEffect.define<null>();

const WIKI_EMBED = /!\[\[([^[\]\n]+?)\]\]/g;
// The URL may hold one level of parentheses ("Foo_(bar).jpg") and be followed by a title.
const MD_IMAGE = /!\[([^\]\n]*)\]\(\s*<?((?:[^()\s<>]|\([^()\s<>]*\))+)>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;

/** Remote images that loaded once: only these also show on the caret's line, so a URL being typed is not fetched at every key. */
const shownRemote = new Set<string>();
/** Remote images that failed, and when: they stay as source until the next try. */
const failedRemote = new Map<string, number>();
const RETRY_REMOTE_MS = 5 * 60_000;

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly width?: number,
    readonly height?: number,
    /** The original URL of an image from another site. */
    readonly remote?: string,
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt && o.width === this.width && o.height === this.height && o.remote === this.remote;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "cm-att-image";
    img.src = this.src;
    img.alt = this.alt;
    img.loading = "lazy";
    img.decoding = "async";
    if (this.width) img.width = this.width;
    if (this.height) img.height = this.height;
    const { remote } = this;
    if (remote) {
      img.addEventListener("load", () => shownRemote.add(remote));
      img.addEventListener("error", () => {
        shownRemote.delete(remote);
        failedRemote.set(remote, Date.now());
        if (img.isConnected) view.dispatch({ effects: refreshImages.of(null) });
      });
    }
    return img;
  }
  ignoreEvent() {
    return false; // a click places the caret, which reveals the source
  }
}

/** Code regions keep their text: no image inside `code` or fences. */
function inCode(view: EditorView, pos: number) {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent)
    if (/Code|HTML|Comment/.test(n.name)) return true;
  return false;
}

/** Lines the selection touches while the editor has focus (the same rule as live-preview.ts). */
function activeLines(view: EditorView) {
  const lines = new Set<number>();
  if (!view.hasFocus) return lines;
  for (const r of view.state.selection.ranges)
    for (let n = view.state.doc.lineAt(r.from).number; n <= view.state.doc.lineAt(r.to).number; n++) lines.add(n);
  return lines;
}

/** An image the lookup resolves `target` to, with the size written in `alt`. */
function resolveImage(lookup: AttachmentLookup, target: string, alt: string) {
  if (/^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(target)) return null; // remote or another scheme
  const clean = target.split("#")[0].trim();
  if (!clean) return null;
  const ref = lookup(clean);
  if (!ref || kindOf(ref.mime) !== "image") return null;
  const a = imageAlt(alt, ref.path);
  return new ImageWidget(attachmentUrl(ref), a.alt, a.width, a.height);
}

/** An image from another site, shown through the lookup's `remoteImage`. */
function remoteImage(lookup: AttachmentLookup, target: string, alt: string, active: boolean) {
  const href = remoteImageHref(target);
  if (!href || !lookup.remoteImage || (active && !shownRemote.has(href))) return null;
  const failed = failedRemote.get(href);
  if (failed !== undefined) {
    if (Date.now() - failed < RETRY_REMOTE_MS) return null;
    failedRemote.delete(href);
  }
  const src = lookup.remoteImage(href);
  if (!src) return null;
  const a = imageAlt(alt, href);
  return new ImageWidget(src, a.alt, a.width, a.height, href);
}

/**
 * Target and alt text of a wiki embed's inner text (between `![[` and `]]`), with the alt written
 * so splitSize reads it: `photo.png|300` gives alt `|300` (size only, so the alt falls back to the
 * file name), `photo.png|Caption` gives `Caption`, `photo.png|Caption|300x200` keeps both.
 */
export function wikiEmbedParts(inner: string): { target: string; alt: string } {
  const pipe = inner.indexOf("|");
  if (pipe === -1) return { target: inner, alt: "" };
  const rest = inner.slice(pipe + 1);
  return { target: inner.slice(0, pipe), alt: /^\d{1,5}(?:x\d{1,5})?$/.test(rest.trim()) ? `|${rest.trim()}` : rest };
}

/** Alt text and size of the Live Preview image for `alt` (as written) and the resolved file path. */
export function imageAlt(alt: string, path: string) {
  const { text, width, height } = splitSize(alt);
  return { alt: text || baseName(path), width, height };
}

function build(view: EditorView, lookup: AttachmentLookup): DecorationSet {
  const { doc } = view.state;
  const fm = frontmatterEnd(view.state);
  const active = activeLines(view);
  const out: Range<Decoration>[] = [];
  const add = (from: number, to: number, widget: ImageWidget) => {
    if (from < fm || inCode(view, from)) return;
    const line = doc.lineAt(from);
    if (line.number !== doc.lineAt(to).number) return;
    if (active.has(line.number)) out.push(Decoration.widget({ widget, side: 1 }).range(to));
    else out.push(Decoration.replace({ widget }).range(from, to));
  };
  for (const { from, to } of view.visibleRanges) {
    const text = doc.sliceString(from, to);
    for (const m of text.matchAll(WIKI_EMBED)) {
      const { target, alt } = wikiEmbedParts(m[1]);
      const w = resolveImage(lookup, target, alt);
      if (w) add(from + m.index!, from + m.index! + m[0].length, w);
    }
    for (const m of text.matchAll(MD_IMAGE)) {
      const w =
        resolveImage(lookup, safeDecode(m[2]), m[1]) ??
        remoteImage(lookup, m[2], m[1], active.has(doc.lineAt(from + m.index!).number));
      if (w) add(from + m.index!, from + m.index! + m[0].length, w);
    }
  }
  return Decoration.set(out, true);
}

export function imageEmbeds(getLookup: () => AttachmentLookup): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.safe(view);
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.viewportChanged ||
          u.focusChanged ||
          u.transactions.some((t) => t.effects.some((e) => e.is(refreshImages))) ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = this.safe(u.view);
      }
      safe(view: EditorView) {
        try {
          return build(view, getLookup());
        } catch (err) {
          console.error("Image previews disabled for this update:", err);
          return Decoration.none;
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [
    plugin,
    EditorView.baseTheme({
      ".cm-att-image": {
        display: "inline-block",
        maxWidth: "100%",
        height: "auto",
        verticalAlign: "middle",
        borderRadius: "8px",
        cursor: "text",
      },
    }),
  ];
}
