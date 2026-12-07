/**
 * Today's daily note path with the web app's defaults (folder "Daily", format YYYY-MM-DD; see
 * src/components/workspace/calendar/daily-prefs.ts). The web keeps custom daily settings in the
 * browser, so the phone uses the defaults until settings sync (parity matrix: calendar).
 */
export const DAILY_FOLDER = "Daily";

export function dailyPath(d: Date = new Date(), folder = DAILY_FOLDER): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const name = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return folder ? `${folder}/${name}` : name;
}
