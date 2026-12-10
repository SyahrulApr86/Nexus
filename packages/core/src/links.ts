/**
 * Wikilink and tag extraction for Obsidian-style notes. Dependency-free; shared by the server
 * (indexing, link rewriting), the web client (autocomplete, backlinks) and the mobile app.
 */
import { maskCode, parseFrontmatter, splitFrontmatter } from "./markdown/parse";

export type WikiLink = {
  raw: string; // full "[[...]]" text
  target: string; // note name/path as written, no heading/alias
  heading?: string;
  alias?: string;
  embed: boolean;
  from: number;
  to: number;
};

const WIKILINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;

export function extractWikiLinks(md: string): WikiLink[] {
  const masked = maskCode(md);
  const links: WikiLink[] = [];
  for (const m of masked.matchAll(WIKILINK_RE)) {
    const inner = m[2];
    const [targetPart, alias] = splitOnce(inner, "|");
    const [target, heading] = splitOnce(targetPart, "#");
    links.push({
      raw: m[0],
      target: target.trim(),
      heading: heading?.trim() || undefined,
      alias: alias?.trim() || undefined,
      embed: m[1] === "!",
      from: m.index!,
      to: m.index! + m[0].length,
    });
  }
  return links;
}

function splitOnce(s: string, sep: string): [string, string | undefined] {
  const i = s.indexOf(sep);
  return i === -1 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)];
}

// #tag, #nested/tag — not headings ("# "), not inside words, not pure numbers.
const TAG_RE = /(^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

/** `fm` lets a caller that already parsed the frontmatter skip a second parse. */
export function extractTags(md: string, fm?: Record<string, unknown>): string[] {
  const { yaml, body } = splitFrontmatter(md);
  fm ??= parseFrontmatter(yaml);
  const tags = new Set<string>();
  const fmTags = fm.tags ?? fm.tag;
  if (Array.isArray(fmTags)) fmTags.forEach((t) => tags.add(String(t).replace(/^#/, "").toLowerCase()));
  else if (typeof fmTags === "string")
    fmTags.split(/[,\s]+/).filter(Boolean).forEach((t) => tags.add(t.replace(/^#/, "").toLowerCase()));
  const masked = maskCode(body);
  for (const m of masked.matchAll(TAG_RE)) tags.add(m[2].toLowerCase());
  return [...tags];
}

/** Normalized key for resolving links: last path segment, no .md, lowercase. */
export function linkKey(target: string): string {
  const noExt = target.replace(/\.md$/i, "");
  return noExt.toLowerCase().trim();
}

/**
 * The note's outgoing link targets, once each (case-insensitive, first spelling kept), in the
 * order they appear: the outgoing links panel. Links into the note itself (`[[#Heading]]`) have no
 * target and are left out.
 */
export function outgoingTargets(md: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of extractWikiLinks(md)) {
    const k = l.target.toLowerCase();
    if (!l.target || seen.has(k)) continue;
    seen.add(k);
    out.push(l.target);
  }
  return out;
}
