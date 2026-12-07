declare const Buffer: { from(bytes: Uint8Array): { toString(encoding: "base64"): string } };

import { base64ToBytes, bytesToBase64 } from "@/lib/base64";

it("matches Node's base64 for every padding length and round-trips", () => {
  for (let len = 0; len < 40; len++) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 97 + len) & 255);
    const encoded = bytesToBase64(bytes);
    expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
    expect(Array.from(base64ToBytes(encoded))).toEqual(Array.from(bytes));
  }
});

it("handles a large buffer in chunks", () => {
  const bytes = Uint8Array.from({ length: 100_003 }, (_, i) => i & 255);
  expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
});
