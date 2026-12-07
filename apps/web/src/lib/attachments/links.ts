/**
 * Rewriting links to attachments that moved (rename, move, folder move). Pure: no database, so it is
 * unit tested (tests/unit/attachment-links.test.ts) and shared by the server and the tests.
 *
 * Handles every form the reading view resolves (src/lib/markdown/attachments.ts):
 *   ![[photo.png]]  ![[photo.png|300]]  [[doc.pdf#page=3|the doc]]
 *   ![alt](photo.png)  ![alt|300](Assets/my%20photo.png)  [doc](<Assets/my doc.pdf> "title")
 * Code spans and fenced code are left alone. A target is rewritten when `resolve` (the vault's
 * attachment lookup from before the move) maps it to a moved file; the new target text comes from
 * `targetFor`, which keeps the short form when it still resolves to the same file.
 */
import { maskCode } from "@nexus/core/markdown";

export type LinkForm = "wiki" | "markdown";

/** The moved file `target` pointed at, as its new vault path, or null when it did not move. */
export type MovedTarget = (target: string) => string | null;

/** The text to write for a link that now points at `newPath`; `original` is the target as written. */
export type TargetFor = (newPath: string, original: string, form: LinkForm) => string;

const WIKI_RE = /(!?)\[\[([^[\]\n]+?)\]\]/g;
// [label](target "title") / ![alt](<target with spaces>). Labels hold no "]" and no newline.
const MD_RE = /(!?)\[([^\]\n]*)\]\(([ \t]*)(<[^<>\n]+>|[^\s()<>]+)([ \t]+(?:"[^"\n]*"|'[^'\n]*'))?([ \t]*)\)/g;

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** "Assets/my photo.png" → "Assets/my%20photo.png": every segment URL-encoded, the slashes kept. */
export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** Does a markdown link target look like a vault file (not a URL, a mail link or an in-page anchor)? */
function isVaultTarget(url: string) {
  return !!url && !/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("attachment:");
}

export function rewriteAttachmentLinks(content: string, moved: MovedTarget, targetFor: TargetFor): string | null {
  const masked = maskCode(content);
  type Edit = { from: number; to: number; text: string };
  const edits: Edit[] = [];

  for (const m of masked.matchAll(WIKI_RE)) {
    const inner = content.slice(m.index! + m[1].length + 2, m.index! + m[0].length - 2);
    const bar = inner.indexOf("|");
    const targetPart = bar === -1 ? inner : inner.slice(0, bar);
    const rest = bar === -1 ? "" : inner.slice(bar);
    const hash = targetPart.indexOf("#");
    const target = (hash === -1 ? targetPart : targetPart.slice(0, hash)).trim();
    const fragment = hash === -1 ? "" : targetPart.slice(hash);
    if (!target) continue;
    const next = moved(target);
    if (next === null) continue;
    const written = targetFor(next, target, "wiki");
    edits.push({ from: m.index!, to: m.index! + m[0].length, text: `${m[1]}[[${written}${fragment}${rest}]]` });
  }

  for (const m of masked.matchAll(MD_RE)) {
    const start = m.index!;
    const raw = content.slice(start, start + m[0].length);
    // Re-match on the real text: the masked copy only told us where the link is.
    const r = new RegExp(MD_RE.source).exec(raw);
    if (!r) continue;
    const [, bang, label, lead, rawTarget, title = "", trail] = r;
    const angled = rawTarget.startsWith("<");
    const url = angled ? rawTarget.slice(1, -1) : rawTarget;
    if (!isVaultTarget(url) || url.startsWith("#") || /^[/\\]{2}/.test(url)) continue;
    const prefix = url.startsWith("attachment:") ? "attachment:" : "";
    const body = url.slice(prefix.length);
    const cut = body.search(/[?#]/);
    const pathPart = cut === -1 ? body : body.slice(0, cut);
    const suffix = cut === -1 ? "" : body.slice(cut);
    const target = safeDecode(pathPart).trim().replace(/^(?:\.\/|\/)+/, "");
    if (!target) continue;
    const next = moved(target);
    if (next === null) continue;
    const written = targetFor(next, target, "markdown");
    const encoded = angled ? written : encodePath(written);
    const newUrl = `${prefix}${encoded}${suffix}`;
    edits.push({
      from: start,
      to: start + m[0].length,
      text: `${bang}[${label}](${lead}${angled ? `<${newUrl}>` : newUrl}${title}${trail})`,
    });
  }

  if (!edits.length) return null;
  edits.sort((a, b) => a.from - b.from);
  let out = "";
  let pos = 0;
  for (const e of edits) {
    if (e.from < pos) continue; // overlapping forms (never expected): keep the first
    out += content.slice(pos, e.from) + e.text;
    pos = e.to;
  }
  out += content.slice(pos);
  return out === content ? null : out;
}

/**
 * The usual `targetFor`: a target written as a bare name stays a bare name when that name still
 * resolves to the file (`resolvesTo(name) === newPath`), otherwise the full vault path is written.
 */
export function shortestTarget(resolvesTo: (target: string) => string | null): TargetFor {
  return (newPath, original) => {
    const name = newPath.slice(newPath.lastIndexOf("/") + 1);
    if (!original.includes("/") && resolvesTo(name) === newPath) return name;
    return newPath;
  };
}
