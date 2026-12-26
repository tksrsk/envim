import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

// Each feature may import the features after it, never the ones before it.
const features = ["app", "neovim", "acp", "mcp", "browser", "navigation", "shared"];
const processes = ["main", "preload", "renderer", "common"];
const boundaries = features.flatMap((feature, rank) => processes.map(process => ({
  files: [`${feature}/${process}/**/*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": ["error", { patterns: [
      { regex: "(^|/)\\.\\.(/|$)", message: "Import with envim/<feature>/<process>/... instead of a path to the parent directory." },
      { regex: `^envim/(?!(${features.join("|")})/)`, message: `Unknown feature. Use one of ${features.join(", ")}.` },
      { regex: `^envim/(${features.slice(0, rank).join("|") || "-"})/`, message: `${feature} may only import features below it.` },
      { regex: `^envim/[^/]+/(?!(${process}|common)(/|$))`, message: `${process} code may only import ${process === "common" ? "" : `${process} and `}common code.` },
    ] }],
  },
})));

export default tseslint.config(
  {
    ignores: ["out/**", "release/**", "node_modules/**"],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
      "@typescript-eslint/no-unused-expressions": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-wrapper-object-types": "off",
      "@typescript-eslint/prefer-as-const": "off",
      "no-bitwise": "error",
      "no-caller": "error",
      "no-case-declarations": "off",
      "no-cond-assign": "error",
      "no-empty": "off",
      "no-unsafe-finally": "off",
      "no-useless-escape": "off",
      "prefer-const": "off",
    },
  },
  ...boundaries,
  {
    files: [
      "neovim/main/grids.ts",
      "neovim/main/highlights.ts",
    ],
    rules: {
      "no-bitwise": "off",
    },
  },
);

