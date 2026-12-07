import type { NoteTree, NoteListItem } from "@/api/types";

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
 * The direct children of `folder` ("" is the vault root): subfolders first, then notes, each in
 * name order the way a file manager sorts (case-insensitive, numbers by value). A folder that
 * exists only because a note path runs through it is listed too.
 */
export function folderEntries(tree: NoteTree, folder: string): FolderEntry[] {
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
  const folders: FolderEntry[] = [...counts.entries()]
    .sort(([a], [b]) => byName.compare(a, b))
    .map(([name, noteCount]) => ({ kind: "folder", path: prefix + name, name, noteCount }));
  notes.sort((a, b) => byName.compare(a.name, b.name));
  return [...folders, ...notes.map((note) => ({ kind: "note" as const, note }))];
}
