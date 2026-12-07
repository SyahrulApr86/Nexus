import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts"],
    rules: {
      // Shared by two apps: nothing from Node, React, Next or either app's own modules.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["node:*", "fs", "path", "crypto", "buffer"], message: "@nexus/editor runs in browsers and WebViews." },
            { group: ["react", "react-*", "next", "next/*", "@/*"], message: "@nexus/editor must not depend on an app." },
          ],
        },
      ],
    },
  },
]);
