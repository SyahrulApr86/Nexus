/**
 * Cheap clipboard checks for the editor's paste handler, kept apart from the HTML converter
 * (html-to-markdown.ts, which pulls in Turndown) so the converter loads only when a paste needs it.
 */

export type PastedImage = { src: string; alt: string };
export type Converted = { markdown: string; images: PastedImage[] };

/** At most this many images of one paste are imported; the rest stay links. */
export const MAX_PASTE_IMAGES = 20;

/** A token Turndown cannot produce from text: a private-use character around the image's index. */
export const imageToken = (i: number) => `\uE000${i}\uE001`;
export const IMAGE_TOKEN_RE = /\uE000(\d+)\uE001/g;

const RICH_TAG = /<(h[1-6]|ul|ol|li|table|strong|em|i|blockquote|pre|code|hr|del|s|strike|img)\b|<a\b[^>]*\bhref=|<b\b(?![^>]*font-weight\s*:\s*(normal|[1-4]00))|<span\b[^>]*style="[^"]*(font-weight\s*:\s*(bold|[6-9]00)|font-style\s*:\s*italic)/i;

/**
 * Whether clipboard HTML carries structure worth converting. Code editors (VS Code, JetBrains,
 * CodeMirror) put the plain text in coloured spans and divs; that pastes as the plain text.
 */
export function isRichHtml(html: string): boolean {
  if (!html.trim()) return false;
  if (/white-space\s*:\s*pre/i.test(html) && !/<(h[1-6]|ul|ol|table|img|a)\b/i.test(html)) return false;
  return RICH_TAG.test(html);
}

/** The pasted text is one link to an image file ("https://…/cat.png?x=1"). */
export function imageUrlOf(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t) || t.length > 2048) return null;
  try {
    const u = new URL(t);
    return /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(u.pathname) ? u.href : null;
  } catch {
    return null;
  }
}

/** A `data:image/…;base64,…` source as a File, or null (not an image, not base64, too large). */
export function dataUriFile(src: string, name: string, maxBytes = 25 * 1024 * 1024): File | null {
  const m = /^data:(image\/(png|jpeg|gif|webp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i.exec(src);
  if (!m) return null;
  const b64 = m[3].replace(/\s+/g, "");
  if (b64.length * 0.75 > maxBytes) return null;
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ext = m[2].toLowerCase() === "jpeg" ? "jpg" : m[2].toLowerCase() === "svg+xml" ? "svg" : m[2].toLowerCase();
  return new File([bytes], `${name}.${ext}`, { type: m[1].toLowerCase() });
}
