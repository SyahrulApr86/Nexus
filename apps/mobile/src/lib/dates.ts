// Formatters are created once (creating Intl objects per row is slow on Hermes). Hermes has no
// Intl.RelativeTimeFormat (found on the Android emulator), so relative times are spelled out here.
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const dayYear = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

/** "just now", "5 min. ago", "3 hr. ago", "2 days ago", then "Nov 14" (with the year when it is another year). */
export function relativeDate(iso: string, now: Date = new Date()): string {
  if (!iso) return "";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const s = Math.round((now.getTime() - t.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min. ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr. ago`;
  if (s < 7 * 86400) {
    const d = Math.floor(s / 86400);
    return d === 1 ? "yesterday" : `${d} days ago`;
  }
  return (t.getFullYear() === now.getFullYear() ? day : dayYear).format(t);
}

const stamp = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** "Dec 7, 2026, 2:05 PM": an exact time, for a version in the history list. */
export function fullDate(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : stamp.format(t);
}
