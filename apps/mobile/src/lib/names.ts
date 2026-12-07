import { joinPath, parentOf } from "./tree";

/** Why a typed note or folder name is refused, or null. The server checks again (pathProblem in @nexus/core). */
export function nameProblem(raw: string): string | null {
  const name = raw.trim();
  if (!name) return "Enter a name.";
  if (/[/\\]/.test(name)) return "A name can’t contain / or \\.";
  if (name === "." || name === "..") return "That name isn’t allowed.";
  if (name.length > 255) return "That name is too long.";
  return null;
}

/** The path after renaming the last segment of `path` to `name`. */
export const renamedPath = (path: string, name: string) => joinPath(parentOf(path), name.trim());
