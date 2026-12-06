import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/*
 * Sealing a user's provider API key at rest (ai_setting.key_cipher).
 *
 * AES-256-GCM with a random 96-bit IV per seal. The 256-bit key is derived with HKDF-SHA256 from a
 * server secret: NEXUS_ENCRYPTION_KEY when set, otherwise BETTER_AUTH_SECRET (already required in
 * production), under an info label used for nothing else, so the auth secret is never used
 * directly as a cipher key. The user id is the additional authenticated data: a sealed key copied
 * into another user's row does not open.
 *
 * Format: "v1." + base64url(iv | tag | ciphertext).
 *
 * Rotation: changing the secret makes every stored key unreadable. openKey then returns null and
 * the app treats the key as missing ("enter your key again"); nothing else breaks. To rotate,
 * change the secret and have users re-enter their keys.
 */

const VERSION = "v1.";
const INFO = "nexus ai provider key v1";

function secret(): string {
  const s = process.env.NEXUS_ENCRYPTION_KEY || process.env.BETTER_AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("NEXUS_ENCRYPTION_KEY or BETTER_AUTH_SECRET must be set (16+ characters)");
  return s;
}

function derivedKey(): Buffer {
  return Buffer.from(hkdfSync("sha256", secret(), "nexus", INFO, 32));
}

export function sealKey(userId: string, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derivedKey(), iv);
  cipher.setAAD(Buffer.from(userId, "utf8"));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return VERSION + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64url");
}

/** The key, or null when it cannot be opened (other user, changed secret, tampered or unknown format). */
export function openKey(userId: string, sealed: string | null | undefined): string | null {
  if (!sealed || !sealed.startsWith(VERSION)) return null;
  try {
    const raw = Buffer.from(sealed.slice(VERSION.length), "base64url");
    if (raw.length < 12 + 16 + 1) return null;
    const decipher = createDecipheriv("aes-256-gcm", derivedKey(), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(userId, "utf8"));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** The last four characters, for "key set ••••abcd". */
export const last4 = (key: string) => key.slice(-4);
