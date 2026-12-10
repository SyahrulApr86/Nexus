/** The list with the item at `from` moved to index `to` (clamped); the same array when nothing moves. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const t = Math.max(0, Math.min(list.length - 1, to));
  if (from < 0 || from >= list.length || from === t) return list as T[];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(t, 0, item);
  return next;
}
