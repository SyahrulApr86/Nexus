import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.dirname(require.resolve("@excalidraw/excalidraw"));
const destination = path.resolve("public/excalidraw-assets");
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
await cp(path.join(root, "fonts"), path.join(destination, "fonts"), { recursive: true });
