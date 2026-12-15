import js from "@eslint/js";
import tseslint from "typescript-eslint";

// The generator, scanner normalisation and other pure folders must be deterministic:
// the same input must always give the same map. These bans enforce that.
const deterministicFiles = [
  "src/core/**",
  "src/scanner/normalize.ts",
  "src/generator/**",
  "src/signals/**",
  "src/outline/**",
  "src/link/**",
];

export default tseslint.config(
  {
    ignores: [
      "dist",
      "coverage",
      "node_modules",
      "test-results",
      // MediaPipe runtime copied by npm run hands:pack: third-party code, generated.
      "public/hands/wasm",
      "playwright-report",
      ".superpowers",
      // Sample sources for the outline tests: deliberately odd code, not ours to lint.
      "tests/fixtures/outline",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: deterministicFiles,
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "Non-deterministic: use the seeded RNG." },
        {
          object: "Date",
          property: "now",
          message: "Non-deterministic: pass time in as an input.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='localeCompare']",
          message: "localeCompare is locale-dependent: use a plain code-unit comparison.",
        },
        {
          selector: "MemberExpression[object.name='Intl'][property.name='Collator']",
          message: "Intl.Collator is locale-dependent: use a plain code-unit comparison.",
        },
      ],
    },
  },
);
