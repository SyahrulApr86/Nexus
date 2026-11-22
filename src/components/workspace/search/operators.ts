/** Every search operator /api/search understands, with an example the help popover inserts on click. */
export const OPERATORS: readonly { example: string; label: string }[] = [
  { example: '"exact phrase"', label: "Words in this order" },
  { example: "-word", label: "Exclude a word or operator" },
  { example: "(a OR b)", label: "Either term; brackets group" },
  { example: "#tag", label: "Tagged, nested tags included" },
  { example: "tag:work", label: "Same as #work" },
  { example: "path:folder/", label: "In a folder (path contains)" },
  { example: 'path:"folder/"', label: "In this folder only (quoted, ends in /)" },
  { example: "file:name", label: "Note name contains" },
  { example: "content:word", label: "Body only, not the name" },
  { example: "line:(a b)", label: "All terms on one line" },
  { example: "section:(a b)", label: "All terms under one heading" },
  { example: "task:word", label: "A task line containing word" },
  { example: "task-todo:word", label: "An open task" },
  { example: "task-done:word", label: "A completed task" },
  { example: "[status]", label: "Has the property" },
  { example: "[status:draft]", label: "Property equals or contains" },
  { example: "match-case:Word", label: "Case-sensitive" },
  { example: "ignore-case:word", label: "Case-insensitive (default)" },
  { example: "/regex/", label: "Regular expression on the body" },
];

/** `query` with `example` appended after a space. */
export function insertOperator(query: string, example: string): string {
  const q = query.replace(/\s+$/, "");
  return q ? `${q} ${example}` : example;
}

/**
 * Queries made by folderQuery for a folder whose name has a `"`, which the engine's quoting cannot
 * carry: the query holds the longest quote-free stretch of the path, and this maps it back.
 */
const quotedFolders = new Map<string, string>();

/**
 * The query that searches one folder: `path:"<folder>/" ` (quoted, so spaces are fine), ready for
 * words. The engine reads path: as "path contains, any case", so the view narrows the hits to the
 * folder itself with folderScope.
 */
export function folderQuery(folder: string): string {
  if (!folder.includes('"')) return `path:"${folder}/" `;
  // Without its closing "/", so a reload (which forgets this map) never reads it as a folder.
  const coarse = `${folder}/`
    .split('"')
    .reduce((a, b) => (b.length > a.length ? b : a), "")
    .replace(/\/$/, "");
  const token = `path:"${coarse || "/"}"`;
  quotedFolders.set(token, folder);
  return `${token} `;
}

const hasToken = (q: string, token: string) => new RegExp(`(?:^|\\s)${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`).test(q);

/**
 * The folder a query is limited to: a top-level, not negated `path:"<folder>/"` (quoted and ending
 * in "/", the shape folderQuery writes), or null. Hits outside it (Archive/Projects for Projects,
 * another case) are dropped by inFolder.
 */
export function folderScope(q: string): string | null {
  for (const [token, folder] of quotedFolders) if (hasToken(q, token)) return folder;
  const m = /(?:^|\s)path:"([^"]*[^"/])\/"(?=\s|$)/.exec(q);
  return m ? m[1] : null;
}

/** Whether a note path lies in `folder` (at any depth). */
export const inFolder = (path: string, folder: string) => path.startsWith(`${folder}/`);
