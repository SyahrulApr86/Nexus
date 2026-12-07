// Formatters are created once (creating Intl objects per row is slow on Hermes).
const rel = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const dayYear = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

/** "just now", "5 min. ago", "3 hr. ago", "2 days ago", then "Nov 14" (with the year when it is another year). */
export function relativeDate(iso: string, now: Date = new Date()): string {
  if (!iso) return "";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const s = Math.round((now.getTime() - t.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return rel.format(-Math.floor(s / 60), "minute");
  if (s < 86400) return rel.format(-Math.floor(s / 3600), "hour");
  if (s < 7 * 86400) return rel.format(-Math.floor(s / 86400), "day");
  return (t.getFullYear() === now.getFullYear() ? day : dayYear).format(t);
}
