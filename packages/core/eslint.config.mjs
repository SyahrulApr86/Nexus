import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts"],
    rules: {
      // Pure, platform-neutral code: nothing from Node, the DOM, React or Next.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["node:*", "fs", "path", "crypto", "buffer"], message: "@nexus/core must not use Node APIs." },
            { group: ["react", "react-*", "next", "next/*", "@/*"], message: "@nexus/core must not depend on the web app." },
          ],
        },
      ],
      "no-restricted-globals": ["error", "Buffer", "process", "window", "document"],
    },
  },
]);
