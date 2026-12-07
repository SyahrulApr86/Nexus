// Compiles the @nexus/core regex paths (scripts/hermes-core-check.ts) with the Hermes compiler that
// ships with React Native. Hermes parses regex literals at compile time, so syntax it does not
// support (lookbehind, \p{…} escapes) fails here instead of on a phone. Running the checks needs a
// Hermes runtime: the dev build's "Core self-check" screen (/dev-checks) prints the same lines.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const compilerRoot = dirname(require.resolve("hermes-compiler/package.json", { paths: [require.resolve("react-native/package.json")] }));
const platformDir = { linux: "linux64-bin", darwin: "osx-bin", win32: "win64-bin" }[process.platform];
const hermesc = join(compilerRoot, "hermesc", platformDir, process.platform === "win32" ? "hermesc.exe" : "hermesc");

const out = mkdtempSync(join(tmpdir(), "hermes-check-"));
const js = join(out, "check.js");
await build({
  entryPoints: [join(here, "hermes-core-check.ts")],
  bundle: true,
  format: "iife",
  // Keep regex literals as written (no down-levelling), so hermesc sees the real syntax.
  target: "es2022",
  outfile: js,
  logLevel: "warning",
});
execFileSync(hermesc, ["-O", "-emit-binary", "-out", join(out, "check.hbc"), js], { stdio: "inherit" });
console.log("Hermes compiled the @nexus/core regex checks.");
