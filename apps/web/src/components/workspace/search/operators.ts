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

/**
 * The tokens of a query outside any bracket group and not negated, and whether one of the
 * top-level tokens is OR. A token is an operator with its quoted value (path:"a b/"), a quoted
 * phrase, a [property], a /regex/ or a word; one that runs straight into the next character
 * (path:"a/"x) is not counted.
 */
function topLevel(q: string): { tokens: string[]; or: boolean } {
  const tokens: string[] = [];
  let or = false;
  let depth = 0;
  const n = q.length;
  const space = (c: string | undefined) => c !== undefined && /\s/.test(c);
  const afterQuote = (i: number) => {
    const close = q.indexOf('"', i + 1);
    return close === -1 ? n : close + 1;
  };
  let i = 0;
  while (i < n) {
    if (space(q[i])) {
      i++;
      continue;
    }
    if (q[i] === ")") {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    let neg = false;
    while (q[i] === "-") {
      neg = true;
      i++;
    }
    if (i >= n) break;
    const from = i;
    const c = q[i];
    if (c === "(") {
      depth++;
      i++;
      continue;
    }
    if (c === '"') i = afterQuote(i);
    else if (c === "[") {
      let j = i + 1;
      while (j < n && q[j] !== "]") j = q[j] === '"' ? afterQuote(j) : j + 1;
      i = j + 1;
    } else if (c === "/") {
      const close = q.indexOf("/", i + 1);
      i = close === -1 ? n : close + 1;
    } else {
      let j = i;
      while (j < n && !space(q[j]) && q[j] !== "(" && q[j] !== ")" && q[j] !== '"') j++;
      i = j;
      if (/:-*$/.test(q.slice(from, j))) {
        if (q[j] === '"') i = afterQuote(j);
        else if (q[j] === "(") {
          // op:(a b) opens a group like a bare bracket.
          depth++;
          i = j + 1;
          continue;
        }
      }
    }
    if (depth > 0) continue;
    const token = q.slice(from, Math.min(i, n));
    if (token === "OR") or = true;
    else if (!neg && (i >= n || space(q[i]))) tokens.push(token);
  }
  return { tokens, or };
}

/**
 * The folder a query is limited to: a `path:"<folder>/"` (quoted and ending in "/", the shape
 * folderQuery writes) that every hit must match, so not negated, not in a bracket group and not
 * in a query with a top-level OR; or null. Hits outside it (Archive/Projects for Projects, another
 * case) are dropped by inFolder.
 */
export function folderScope(q: string): string | null {
  const { tokens, or } = topLevel(q);
  if (or) return null;
  for (const t of tokens) {
    const folder = quotedFolders.get(t);
    if (folder !== undefined) return folder;
  }
  for (const t of tokens) {
    const m = /^path:"([^"]*[^"/])\/"$/.exec(t);
    if (m) return m[1];
  }
  return null;
}

/** Whether a note path lies in `folder` (at any depth). */
export const inFolder = (path: string, folder: string) => path.startsWith(`${folder}/`);
