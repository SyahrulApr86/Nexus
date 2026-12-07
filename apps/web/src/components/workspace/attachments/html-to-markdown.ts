/**
 * Clipboard HTML → Markdown, for pasting from web pages, Google Docs, Notion, Word and the like.
 *
 * Turndown (7.2.5, MIT) does the conversion with the GFM rules from @joplin/turndown-plugin-gfm
 * (1.0.71, MIT, published with provenance): tables, strikethrough, task lists, highlighted code.
 * The HTML is never put into the live page: in the browser Turndown parses it with DOMParser into an
 * inert document (no script runs, no image loads), in tests with domino. Scripts, styles, frames,
 * forms and other non-content elements are dropped before conversion, and the Markdown it gives
 * back is rendered later through the app's sanitising pipeline like any typed text.
 *
 * Images come back as tokens (`imageToken(i)`) with their source and alt in `images`, so the
 * editor can import them as attachments and put the embed where each one stood.
 */
import TurndownService from "turndown";
import * as gfmPlugin from "@joplin/turndown-plugin-gfm";

import { imageToken, type Converted, type PastedImage } from "./paste-detect";

type Plugin = (service: TurndownService) => void;
// The plugin is CommonJS; only these three rules are used (tables, ~~strike~~, task lists).
const { tables, strikethrough, taskListItems } = gfmPlugin as unknown as Record<"tables" | "strikethrough" | "taskListItems", Plugin>;

const DROP = ["script", "style", "noscript", "template", "iframe", "frame", "frameset", "object", "embed", "applet", "head", "meta", "link", "title", "base", "form", "button", "select", "textarea", "canvas", "audio", "video", "map", "dialog"] as const;

type El = HTMLElement;
const styleOf = (n: Node) => ((n as El).getAttribute?.("style") ?? "").toLowerCase();
const isBoldStyle = (s: string) => /font-weight\s*:\s*(bold|[6-9]00)/.test(s);
const isItalicStyle = (s: string) => /font-style\s*:\s*italic/.test(s);
const isNormalWeight = (s: string) => /font-weight\s*:\s*(normal|[1-4]00)/.test(s);

/** Language of a code block: `class="language-ts"`, `lang="ts"`, GitHub's `highlight-source-ts`. */
function codeLanguage(pre: El): string {
  const code = pre.firstElementChild?.nodeName === "CODE" ? (pre.firstElementChild as El) : null;
  const classes = `${code?.getAttribute("class") ?? ""} ${pre.getAttribute("class") ?? ""} ${(pre.parentNode as El | null)?.getAttribute?.("class") ?? ""}`;
  const m = /(?:^|\s)(?:language|lang|highlight-source|highlight)-([\w+#-]+)/.exec(classes);
  const lang = m?.[1] ?? pre.getAttribute("lang") ?? code?.getAttribute("data-lang") ?? pre.getAttribute("data-language") ?? "";
  return /^[\w+#-]{1,30}$/.test(lang) ? lang.toLowerCase() : "";
}

function service(images: PastedImage[]): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "*",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });
  td.use([tables, strikethrough, taskListItems]);
  td.remove([...DROP] as unknown as TurndownService.Filter);
  // Form fields other than task checkboxes carry no text worth keeping.
  td.addRule("inputs", {
    filter: (n) => n.nodeName === "INPUT" && (n as El).getAttribute("type") !== "checkbox",
    replacement: () => "",
  });

  // Google Docs wraps the whole selection in <b style="font-weight:normal">: not bold.
  td.addRule("normalBold", {
    filter: (n) => (n.nodeName === "B" || n.nodeName === "STRONG") && isNormalWeight(styleOf(n)),
    replacement: (content) => content,
  });
  // Google Docs and Word mark bold and italic with styled spans.
  td.addRule("styledSpan", {
    filter: (n) => n.nodeName === "SPAN" && (isBoldStyle(styleOf(n)) || isItalicStyle(styleOf(n))),
    replacement: (content, n) => {
      if (!content.trim()) return content;
      const s = styleOf(n);
      const lead = /^\s*/.exec(content)![0];
      const trail = /\s*$/.exec(content)![0];
      let inner = content.trim();
      if (isItalicStyle(s)) inner = `*${inner}*`;
      if (isBoldStyle(s)) inner = `**${inner}**`;
      return lead + inner + trail;
    },
  });

  // Word: list bullets are text in a span marked mso-list:Ignore, list items are paragraphs.
  td.addRule("wordListMarker", {
    filter: (n) => n.nodeName === "SPAN" && /mso-list\s*:\s*ignore/.test(styleOf(n)),
    replacement: () => "",
  });
  td.addRule("wordListParagraph", {
    filter: (n) => n.nodeName === "P" && /\bMsoListParagraph/.test((n as El).getAttribute("class") ?? ""),
    replacement: (content) => `\n- ${content.trim()}\n`,
  });

  td.addRule("fencedWithLanguage", {
    filter: (n) => n.nodeName === "PRE",
    replacement: (_content, n) => {
      const pre = n as El;
      const text = (pre.textContent ?? "").replace(/\n$/, "");
      const lang = codeLanguage(pre);
      // A fence longer than any backtick run inside, so the code cannot close it.
      const runs = text.match(/`{3,}/g) ?? [];
      const fence = "`".repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
      return `\n\n${fence}${lang}\n${text}\n${fence}\n\n`;
    },
  });

  // "- item" with one space (Obsidian's style), nested content indented to the text; paragraphs
  // inside an item (Google Docs, Notion) do not make the whole list loose.
  td.addRule("listItem", {
    filter: "li",
    replacement: (content, n, options) => {
      const parent = n.parentNode as El;
      let prefix = `${options.bulletListMarker} `;
      if (parent.nodeName === "OL") {
        const start = Number(parent.getAttribute("start") ?? 1);
        const index = Array.prototype.indexOf.call(parent.children, n);
        prefix = `${(Number.isFinite(start) ? start : 1) + index}. `;
      }
      const body = content
        .replace(/^\n+/, "")
        .replace(/\n+$/, "")
        .replace(/\n{2,}(?=\s*(?:[-*+]|\d+\.)\s)/g, "\n")
        .replace(/^(\[[ xX]\])\s+/, "$1 ")
        .replace(/\n/g, `\n${" ".repeat(prefix.length)}`);
      return `${prefix}${body}${n.nextSibling && !/\n$/.test(body) ? "\n" : ""}`;
    },
  });
  td.addRule("paragraphInItem", {
    filter: (n) => n.nodeName === "P" && n.parentNode?.nodeName === "LI",
    replacement: (content, n) => (n.nextSibling && (n.nextSibling as El).nodeName === "P" ? `${content}\n\n` : content),
  });

  // Only web, mail and in-page links survive; javascript:, data:, file: and the like keep their text.
  td.addRule("safeLinks", {
    filter: (n) => n.nodeName === "A" && !!(n as El).getAttribute("href") && !/^(https?:|mailto:|#)/i.test(((n as El).getAttribute("href") ?? "").trim()),
    replacement: (content) => content,
  });

  td.addRule("images", {
    filter: "img",
    replacement: (_content, n) => {
      const img = n as El;
      const raw = (img.getAttribute("src") ?? "").trim();
      // Wikipedia and many CDNs use protocol-relative sources.
      const src = raw.startsWith("//") ? `https:${raw}` : raw;
      const alt = (img.getAttribute("alt") ?? "").replace(/[\r\n[\]]+/g, " ").replace(/\s+/g, " ").trim();
      if (!src) return alt;
      images.push({ src, alt });
      return imageToken(images.length - 1);
    },
  });
  return td;
}

/** Converts clipboard HTML. `images[i]` is the image that `imageToken(i)` stands for. */
export function htmlToMarkdown(html: string): Converted {
  const images: PastedImage[] = [];
  // Comments and the Windows clipboard's fragment markers are not content.
  const clean = html.replace(/<!--[\s\S]*?-->/g, "").replace(/^[\s\S]*?<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, "");
  let markdown = service(images).turndown(clean);
  // Turndown escapes Markdown it sees in text; keep blank-line runs to one.
  markdown = markdown.replace(/\n{3,}/g, "\n\n").trim();
  return { markdown, images };
}
