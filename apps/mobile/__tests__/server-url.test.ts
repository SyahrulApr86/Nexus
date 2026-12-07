import { normalizeServerUrl } from "@/auth/server-url";

describe("normalizeServerUrl", () => {
  it("keeps an https origin and drops paths and trailing slashes", () => {
    expect(normalizeServerUrl("https://nexus.example.com/vault/")).toEqual({ ok: true, url: "https://nexus.example.com" });
  });
  it("adds https:// when the scheme is missing", () => {
    expect(normalizeServerUrl("  nexus.example.com ")).toEqual({ ok: true, url: "https://nexus.example.com" });
  });
  it("allows plain http only for a local or private-network server", () => {
    expect(normalizeServerUrl("http://192.168.1.20:3000")).toEqual({ ok: true, url: "http://192.168.1.20:3000" });
    expect(normalizeServerUrl("http://localhost:3000").ok).toBe(true);
    expect(normalizeServerUrl("http://nexus.example.com")).toEqual({
      ok: false,
      error: "Use https:// for a server on the internet. Plain http:// works only on your own network.",
    });
  });
  it("refuses something that is not a web address", () => {
    expect(normalizeServerUrl("ftp://x")).toMatchObject({ ok: false });
    expect(normalizeServerUrl("")).toMatchObject({ ok: false });
  });
});
