import type { NoteTree, NoteListItem } from "@/api/types";
import type { SortOrder } from "./explorer-sort";

export type FolderEntry =
  | { kind: "folder"; path: string; name: string; noteCount: number }
  | { kind: "note"; note: NoteListItem };

export const parentOf = (path: string) => {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
};
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

const byName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * The direct children of `folder` ("" is the vault root): subfolders first, then notes. Names sort
 * the way a file manager does (case-insensitive, numbers by value); `sort` is the web explorer's
 * order: folders follow the name direction, notes the chosen order. A folder that exists only
 * because a note path runs through it is listed too.
 */
export function folderEntries(tree: NoteTree, folder: string, sort: SortOrder = "name-asc"): FolderEntry[] {
  const prefix = folder ? `${folder}/` : "";
  const counts = new Map<string, number>();
  const notes: NoteListItem[] = [];
  const touch = (name: string) => {
    if (!counts.has(name)) counts.set(name, 0);
  };
  for (const f of tree.folders) {
    if (!f.startsWith(prefix) || f === folder) continue;
    touch(f.slice(prefix.length).split("/")[0]);
  }
  for (const n of tree.notes) {
    if (!n.path.startsWith(prefix)) continue;
    const rest = n.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash === -1) notes.push(n);
    else {
      const name = rest.slice(0, slash);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const dir = sort === "name-desc" ? -1 : 1;
  const folders: FolderEntry[] = [...counts.entries()]
    .sort(([a], [b]) => dir * byName.compare(a, b))
    .map(([name, noteCount]) => ({ kind: "folder", path: prefix + name, name, noteCount }));
  const time = (n: NoteListItem) => Date.parse(n.updatedAt) || 0;
  if (sort === "modified-desc") notes.sort((a, b) => time(b) - time(a) || byName.compare(a.name, b.name));
  else if (sort === "modified-asc") notes.sort((a, b) => time(a) - time(b) || byName.compare(a.name, b.name));
  else notes.sort((a, b) => dir * byName.compare(a.name, b.name));
  return [...folders, ...notes.map((note) => ({ kind: "note" as const, note }))];
}
