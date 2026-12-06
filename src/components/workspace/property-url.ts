/** The whole value is one http(s) URL (no spaces). Other schemes stay plain text, so no javascript: links. */
export function webUrl(s: string): string | null {
  const t = s.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    const u = new URL(t);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}
