/**
 * Paste and drop in the editor.
 *
 * - Files (a screenshot, files dropped from the device): each uploads (POST /api/attachments, one
 *   after the other so they land in the order given) behind an "Uploading <name>…" placeholder,
 *   which turns into the embed on success or disappears with an error toast on failure.
 * - Rich HTML (a web page, Google Docs, Notion, Word): converted to Markdown (html-to-markdown.ts,
 *   loaded on first use). Its images are imported as attachments where they stood: `data:` images
 *   upload, web images are downloaded by the server (POST /api/attachments/import-url); one that
 *   cannot be imported stays a Markdown link to its source.
 * - A bare image link: pasted as text, with a toast offering to download it as an attachment.
 * - Ctrl/Cmd+Shift+V always pastes plain text. Inside code and the frontmatter paste is plain too.
 */
import { syntaxTree } from "@codemirror/language";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { frontmatterEnd } from "../live-preview";
import { filesOf, uploadName, type LinkFormat } from "./model";
import { IMAGE_TOKEN_RE, MAX_PASTE_IMAGES, dataUriFile, imageUrlOf, isRichHtml, type Converted } from "./paste-detect";
import { addPlaceholders, finishUpload, uploadPlaceholders } from "./upload-field";
import type { UploadResult } from "./context";

export type UploadHandlers = {
  /** Upload one file into the folder the settings pick for this note. */
  upload: (file: File) => Promise<UploadResult>;
  /** Have the server download an image from a web link into that folder. */
  importUrl: (url: string) => Promise<UploadResult>;
  notify: (message: string, error?: boolean) => void;
  /** A toast with one action button. */
  offer: (message: string, action: { label: string; run: () => void }) => void;
  /** The embed form for new attachments. */
  format: LinkFormat;
};

let nextId = 1;
/** Set by Mod+Shift+V just before the browser's paste event: paste the plain text. */
let plainUntil = 0;

async function run(view: EditorView, picked: File[], pos: number, pasted: boolean, get: () => UploadHandlers | null, replace?: { from: number; to: number }) {
  // A pasted screenshot ("image.png") gets its final name now, so the placeholder shows it too.
  const files = pasted
    ? picked.map((f) => {
        const name = uploadName(f.name, f.type, true);
        return name === f.name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified });
      })
    : picked;
  // Never inside the YAML frontmatter: an embed there would break it. Land on the line after it.
  const fm = frontmatterEnd(view.state);
  const inFm = fm > 0 && (replace ? replace.from : pos) <= fm;
  const atEnd = inFm && fm === view.state.doc.length;
  const at = inFm ? fm + 1 : replace ? replace.from : pos;
  const batch = files.map((f) => ({ id: nextId++, name: f.name || "file", pos: at }));
  view.dispatch({
    ...(atEnd
      ? { changes: { from: fm, insert: "\n" } }
      : !inFm && replace && replace.to > replace.from
        ? { changes: { from: replace.from, to: replace.to } }
        : {}),
    effects: addPlaceholders.of(batch),
    userEvent: "input.upload",
  });
  let inserted = 0;
  for (let i = 0; i < files.length; i++) {
    const h = get();
    if (!h) return;
    const r = await h.upload(files[i]);
    // The note may have been closed meanwhile: the file is stored, it just isn't embedded.
    const alive = view.dom.isConnected;
    const spec = alive ? finishUpload(view.state, batch[i].id, r.ok ? r.item.path : null, inserted, frontmatterEnd(view.state), { format: h.format }) : null;
    if (spec) view.dispatch(spec);
    if (!r.ok) h.notify(r.message, true);
    else if (spec) inserted++;
    else h.notify(`Uploaded ${r.item.path}, but the note was closed before it could be embedded.`);
  }
}

/** Inside fenced or inline code, or the frontmatter: paste stays plain text. */
function inPlainZone(view: EditorView, pos: number): boolean {
  const fm = frontmatterEnd(view.state);
  if (fm > 0 && pos <= fm) return true;
  for (let n: { name: string; parent: unknown } | null = syntaxTree(view.state).resolveInner(pos, -1); n; n = n.parent as typeof n)
    if (/^(FencedCode|CodeBlock|InlineCode|CodeText|HTMLBlock)$/.test(n.name)) return true;
  return false;
}

const remote = (src: string) => /^https?:\/\//i.test(src);
/** Markdown that keeps a web image as a link when it could not be imported. */
const linkTo = (alt: string, src: string) => `![${alt}](<${src.replace(/[<>\n]/g, encodeURIComponent)}>)`;

/**
 * Inserts converted Markdown in place of the selection, then imports its images one at a time,
 * each behind a placeholder at the spot its token stood.
 */
async function insertConverted(view: EditorView, conv: Converted, range: { from: number; to: number }, get: () => UploadHandlers | null) {
  type Job = { id: number; offset: number; src: string; alt: string };
  const jobs: Job[] = [];
  let text = "";
  let last = 0;
  for (const m of conv.markdown.matchAll(IMAGE_TOKEN_RE)) {
    text += conv.markdown.slice(last, m.index);
    last = m.index! + m[0].length;
    const img = conv.images[Number(m[1])];
    if (!img) continue;
    const importable = img.src.startsWith("data:image/") || remote(img.src);
    if (importable && jobs.length < MAX_PASTE_IMAGES) jobs.push({ id: nextId++, offset: text.length, src: img.src, alt: img.alt });
    // A relative, blob: or other source cannot be fetched: keep its alt text; too many: keep the link.
    else text += remote(img.src) ? linkTo(img.alt, img.src) : img.alt;
  }
  text += conv.markdown.slice(last);

  view.dispatch({
    changes: { from: range.from, to: range.to, insert: text },
    selection: { anchor: range.from + text.length },
    userEvent: "input.paste",
    scrollIntoView: true,
  });
  if (!jobs.length) return;
  view.dispatch({
    effects: addPlaceholders.of(jobs.map((j) => ({ id: j.id, pos: range.from + j.offset, name: j.alt || "image" }))),
  });

  let failed = 0;
  for (const j of jobs) {
    const h = get();
    if (!h) return;
    let r: UploadResult;
    if (j.src.startsWith("data:")) {
      const file = dataUriFile(j.src, "image");
      r = file ? await h.upload(new File([file], uploadName(file.name, file.type, true), { type: file.type })) : { ok: false, message: "" };
    } else r = await h.importUrl(j.src);
    if (!view.dom.isConnected) return;
    const fallback = remote(j.src) ? linkTo(j.alt, j.src) : j.alt;
    const spec = finishUpload(view.state, j.id, r.ok ? r.item.path : null, 0, frontmatterEnd(view.state), { format: h.format, inline: true, fallback });
    if (spec) view.dispatch(spec);
    if (!r.ok) failed++;
  }
  if (failed) get()?.notify(failed === 1 ? "One image couldn’t be imported. It stays a link to its source." : `${failed} images couldn’t be imported. They stay links to their source.`, true);
}

/** The occurrence of `text` nearest `near`, or -1. */
function nearest(doc: string, text: string, near: number): number {
  let best = -1;
  for (let i = doc.indexOf(text); i !== -1; i = doc.indexOf(text, i + 1))
    if (best === -1 || Math.abs(i - near) < Math.abs(best - near)) best = i;
  return best;
}

/** Replace the pasted image link with its embed, downloading it into the vault. */
async function downloadLink(view: EditorView, url: string, near: number, get: () => UploadHandlers | null) {
  const h = get();
  if (!h || !view.dom.isConnected) return;
  const at = nearest(view.state.doc.toString(), url, near);
  if (at === -1) return h.notify("The link isn’t in the note any more.", true);
  const id = nextId++;
  view.dispatch({ changes: { from: at, to: at + url.length }, effects: addPlaceholders.of([{ id, pos: at, name: "image" }]), userEvent: "input.upload" });
  const r = await h.importUrl(url);
  if (!view.dom.isConnected) return;
  const spec = finishUpload(view.state, id, r.ok ? r.item.path : null, 0, frontmatterEnd(view.state), { format: h.format, inline: true, fallback: url });
  if (spec) view.dispatch(spec);
  if (!r.ok) h.notify(r.message, true);
}

export function attachmentUploads(get: () => UploadHandlers | null): Extension {
  return [
    uploadPlaceholders,
    // Runs before the default keymap; returns false so the browser still pastes.
    Prec.highest(
      keymap.of(
        // Both spellings: with Shift held the key arrives as "V" (and as "v" by key code).
        ["Mod-Shift-v", "Mod-Shift-V"].map((key) => ({
          key,
          run: () => {
            plainUntil = Date.now() + 1000;
            return false;
          },
        })),
      ),
    ),
    EditorView.domEventHandlers({
      paste(e, view) {
        const data = e.clipboardData;
        if (!data || !get()) return false;
        const text = data.getData("text/plain");
        const plain = Date.now() < plainUntil;
        if (text) plainUntil = 0; // an empty paste (nothing on the clipboard) leaves the request armed
        const html = data.types.includes("text/html") ? data.getData("text/html") : "";
        const { from, to } = view.state.selection.main;

        if (plain || inPlainZone(view, from)) {
          if (!text) return false;
          e.preventDefault();
          view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
          return true;
        }

        // Files without text: a screenshot, or an image copied from a page ("Copy image").
        if (!data.types.includes("text/plain")) {
          const files = filesOf(data);
          if (files.length) {
            e.preventDefault();
            void run(view, files, from, true, get, { from, to });
            return true;
          }
        }

        if (html && isRichHtml(html)) {
          e.preventDefault();
          void import("./html-to-markdown")
            .then(({ htmlToMarkdown }) => {
              const conv = htmlToMarkdown(html);
              // Nothing structural survived: paste the text as it was copied.
              if (!conv.images.length && (!conv.markdown.trim() || conv.markdown.trim() === text.trim()))
                return void view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.paste", scrollIntoView: true });
              return insertConverted(view, conv, { from, to }, get);
            })
            .catch(() => view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.paste" }));
          return true;
        }

        const url = imageUrlOf(text);
        if (url) {
          // The browser pastes the text; then offer to fetch the image.
          setTimeout(() => get()?.offer("Pasted an image link.", { label: "Download as attachment", run: () => void downloadLink(view, url, from, get) }), 0);
        }
        return false;
      },
      dragover(e) {
        if (!e.dataTransfer?.types.includes("Files") || !get()) return false;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        return false; // CodeMirror still draws its drop cursor
      },
      drop(e, view) {
        if (!e.dataTransfer?.types.includes("Files") || !get()) return false;
        const files = filesOf(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
        void run(view, files, pos, false, get);
        return true;
      },
    }),
    EditorView.baseTheme({
      ".cm-att-uploading": {
        fontFamily: "var(--font-ui)",
        fontSize: "13px",
        color: "var(--muted)",
        backgroundColor: "var(--code-bg)",
        borderRadius: "4px",
        padding: "1px 6px",
        margin: "0 2px",
        whiteSpace: "nowrap",
      },
    }),
  ];
}
