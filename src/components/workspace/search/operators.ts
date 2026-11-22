/** Every search operator /api/search understands, with an example the help popover inserts on click. */
export const OPERATORS: readonly { example: string; label: string }[] = [
  { example: '"exact phrase"', label: "Words in this order" },
  { example: "-word", label: "Exclude a word or operator" },
  { example: "(a OR b)", label: "Either term; brackets group" },
  { example: "#tag", label: "Tagged, nested tags included" },
  { example: "tag:work", label: "Same as #work" },
  { example: "path:folder/", label: "In a folder (path contains)" },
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

/** The query that searches one folder: `path:"<folder>/" ` (quoted, so spaces are fine), ready for words. */
export function folderQuery(folder: string): string {
  return `path:"${folder.replace(/"/g, "")}/" `;
}
