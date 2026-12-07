const path = require("node:path");

// d3-force and its d3 dependencies are ES modules for bundlers; Jest gets their UMD builds instead.
const d3Dir = require("node:fs").realpathSync(path.join(__dirname, "node_modules", "d3-force"));
const d3 = (name) => path.join(d3Dir, "..", name, "dist", `${name}.js`);

/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  testMatch: ["<rootDir>/__tests__/**/*.test.ts?(x)"],
  moduleNameMapper: {
    "^d3-force$": d3("d3-force"),
    "^d3-dispatch$": d3("d3-dispatch"),
    "^d3-quadtree$": d3("d3-quadtree"),
    "^d3-timer$": d3("d3-timer"),
  },
};
