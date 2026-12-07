const preset = require("jest-expo/jest-preset");

/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  // lib0 (used by @nexus/editor/collab/mode) ships ESM only, so it is transformed too.
  transformIgnorePatterns: preset.transformIgnorePatterns.map((p) => p.replace("standard-navigation))", "standard-navigation|lib0))")),
  testMatch: ["<rootDir>/__tests__/**/*.test.ts?(x)"],
};
