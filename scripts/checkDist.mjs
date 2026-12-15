// What a production build must look like (spec-explorer.md section 6.2). Pure: scripts/check-dist.mjs
// lists dist/ and passes it in; tests/build/checkDist.test.ts checks the rules.
//
//  - index.html links exactly one script and one stylesheet (the snapshot export inlines exactly those);
//  - assets/ holds exactly one .js and one .css: the app shell;
//  - hands/ holds the tracker worker, the classic WASM runtime and the pinned model, and nothing for dev;
//  - no file points at a CDN.

import { DEV_WASM_FILES, MODEL_FILE, WASM_FILES } from "./handsPackManifest.mjs";

const CDN =
  /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|storage\.googleapis\.com|fonts\.googleapis\.com/;

/**
 * @param {{ path: string; size: number }[]} listing files under dist/, paths relative with "/"
 * @param {string} indexHtml dist/index.html
 * @param {(path: string) => string} readText text of a JS/CSS/HTML file under dist/
 * @param {string} modelSha the SHA-256 of dist/hands/<model>
 * @param {string} expectedSha the pinned SHA-256
 * @returns {string[]} problems; empty means the build is fine
 */
export function checkDist(listing, indexHtml, readText, modelSha, expectedSha) {
  const problems = [];
  const paths = listing.map((f) => f.path);
  const scripts = [...indexHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  const styles = [...indexHtml.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)];
  if (scripts.length !== 1) problems.push(`index.html links ${scripts.length} scripts (want 1)`);
  if (styles.length !== 1) problems.push(`index.html links ${styles.length} stylesheets (want 1)`);
  if (/<link\b[^>]*rel="modulepreload"/.test(indexHtml))
    problems.push("index.html preloads extra modules");

  const assets = paths.filter((p) => p.startsWith("assets/"));
  const js = assets.filter((p) => p.endsWith(".js"));
  const css = assets.filter((p) => p.endsWith(".css"));
  if (js.length !== 1) problems.push(`assets/ has ${js.length} .js files (want 1)`);
  if (css.length !== 1) problems.push(`assets/ has ${css.length} .css files (want 1)`);
  const extra = assets.filter((p) => !p.endsWith(".js") && !p.endsWith(".css"));
  if (extra.length > 0) problems.push(`assets/ has other files: ${extra.join(", ")}`);

  if (!paths.some((p) => /^hands\/tracker\.worker-[\w-]+\.js$/.test(p)))
    problems.push("hands/ has no tracker worker");
  for (const f of WASM_FILES)
    if (!paths.includes(`hands/wasm/${f}`)) problems.push(`hands/wasm/${f} is missing`);
  for (const f of DEV_WASM_FILES)
    if (paths.includes(`hands/wasm/${f}`)) problems.push(`hands/wasm/${f} is dev-only but shipped`);
  if (!paths.includes(`hands/${MODEL_FILE}`)) problems.push(`hands/${MODEL_FILE} is missing`);
  else if (modelSha !== expectedSha) problems.push(`hands/${MODEL_FILE} is not the pinned model`);

  for (const p of paths.filter((x) => /\.(js|css|html)$/.test(x) && !x.startsWith("hands/wasm/"))) {
    if (CDN.test(readText(p))) problems.push(`${p} refers to a CDN`);
  }
  return problems;
}
