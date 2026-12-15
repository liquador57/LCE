import { rmSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { APP_CSP as CSP } from "./src/csp.ts";
import { DEV_WASM_FILES } from "./scripts/handsPackManifest.mjs";

// Adds the Content-Security-Policy meta tag to production builds only.
// The dev server needs inline scripts for hot reload, which this CSP would block.
function productionCsp(): Plugin {
  return {
    name: "lce-production-csp",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

// public/hands/wasm/ also holds MediaPipe's ES-module runtime, which only the dev server uses (it serves
// workers as modules). Builds drop it: about 15 MB nobody would download.
function dropDevRuntime(): Plugin {
  let outDir = "dist";
  return {
    name: "lce-drop-dev-runtime",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      for (const f of DEV_WASM_FILES) rmSync(join(outDir, "hands", "wasm", f), { force: true });
    },
  };
}

export default defineConfig({
  // Relative base so the build works under GitHub Pages subpaths.
  base: "./",
  // A classic (iife) worker: a snapshot opened from disk (file://) can start a classic blob: worker but not a module one.
  // The hand tracker (src/hands/tracker.worker.ts) is the one worker that is NOT inlined: it is part of the
  // optional hand pack (spec-explorer.md section 6.2), so it is written next to the pack in hands/ and the
  // app shell in assets/ stays one script and one stylesheet.
  worker: {
    format: "iife",
    rolldownOptions: { output: { entryFileNames: "hands/[name]-[hash].js" } },
  },
  plugins: [productionCsp(), dropDevRuntime()],
  build: {
    // The snapshot export inlines the app's one script and one stylesheet into a single .html file,
    // so the build must never split off extra chunks.
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
