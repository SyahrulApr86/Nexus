import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import type { PickedFile } from "@/api/vaults";

/**
 * Vault export and import on the device: the export .zip is downloaded into the cache and handed
 * to the share sheet (Files, Drive, AirDrop, …); an import picks files with the system picker.
 */

const stamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const safe = (s: string) => s.replace(/[^\p{L}\p{N} _.-]+/gu, "").trim().replace(/\s+/g, "-") || "vault";

export async function shareVaultExport(req: { url: string; headers: Record<string, string> }, vaultName: string): Promise<void> {
  if (Platform.OS === "web") throw new Error("Export the vault from the web app in a browser.");
  const dir = new Directory(Paths.cache, "exports");
  if (!dir.exists) dir.create({ intermediates: true });
  const target = new File(dir, `${safe(vaultName)}-${stamp()}.zip`);
  const file = await File.downloadFileAsync(req.url, target, { headers: req.headers, idempotent: true });
  try {
    if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn’t available on this device.");
    await Sharing.shareAsync(file.uri, { mimeType: "application/zip", UTI: "public.zip-archive", dialogTitle: `Export ${vaultName}` });
  } finally {
    // The share sheet has its own copy once it returns; the cache file is not needed any more.
    try {
      file.delete();
    } catch {}
  }
}

/** Opens the system file picker for an import. Resolves null when the person cancels. */
export async function pickImportFiles(): Promise<PickedFile[] | null> {
  const r = await DocumentPicker.getDocumentAsync({
    type: ["application/zip", "application/x-zip-compressed", "text/markdown", "text/plain", "application/octet-stream"],
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (r.canceled) return null;
  const files = r.assets.filter((a) => /\.(zip|md|canvas)$/i.test(a.name));
  if (!files.length) throw new Error("Pick a .zip of a vault, or .md or .canvas files.");
  return files.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType }));
}
