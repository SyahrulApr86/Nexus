export type PropertyRow = { key: string; kind: "text" | "list" | "tags" | "url"; values: string[] };

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

function text(v: unknown): string {
  if (v === true) return "Yes";
  if (v === false) return "No";
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Frontmatter as rows for the properties sheet (read-only in v1; editing is in the parity matrix). */
export function propertyRows(fm: Record<string, unknown> | null): PropertyRow[] {
  if (!fm) return [];
  return Object.entries(fm).map(([key, v]) => {
    const values = (Array.isArray(v) ? v : [v]).map(text).filter((s) => s !== "");
    if (key === "tags" || key === "tag" || key === "aliases") return { key, kind: key === "aliases" ? "list" : "tags", values };
    if (values.length === 1 && isUrl(values[0]) && !Array.isArray(v)) return { key, kind: "url", values };
    return { key, kind: Array.isArray(v) ? "list" : "text", values };
  });
}
