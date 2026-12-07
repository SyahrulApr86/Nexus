/* Entry for scripts/check-hermes.mjs: the device self-check, printed one line per check. */
import { runCoreSelfCheck } from "../src/lib/core-self-check";

declare const print: (s: string) => void;
for (const r of runCoreSelfCheck()) print(`${r.ok ? "ok" : "FAIL"} ${r.name}: ${r.got}`);
