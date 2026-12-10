import { splitFrontmatter } from "./parse";

/**
 * Words of prose in a note, as the status bar counts them: frontmatter and markdown syntax (list
 * markers, task boxes, code fences, link targets, comments) are not counted; an aliased wikilink
 * counts its shown text.
 */
export function countWords(md: string): number {
  const body = splitFrontmatter(md)
    .body.replace(/^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "$1")
    .replace(/^[ \t]*(?:`{3,}|~{3,}).*$/gm, "")
    .replace(/\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "]")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, " ");
  const m = body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}
