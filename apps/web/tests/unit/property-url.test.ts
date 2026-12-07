import { describe, expect, it } from "vitest";
import { webUrl } from "@/components/workspace/property-url";

describe("webUrl (clickable property values)", () => {
  it("accepts a single http or https URL", () => {
    expect(webUrl("https://nexus.syahrulapriansyah.com")).toBe("https://nexus.syahrulapriansyah.com/");
    expect(webUrl("  http://example.com/a?b=1#c  ")).toBe("http://example.com/a?b=1#c");
  });
  it("leaves other text and schemes as plain text", () => {
    for (const s of ["", "example.com", "see https://a.com", "https://a.com and more", "javascript:alert(1)", "ftp://a.com", "mailto:a@b.c", "https://"])
      expect(webUrl(s)).toBeNull();
  });
});
