/* global console, process -- Node globals; this file is not covered by the TypeScript config */
// Builds the hand-tracking pack in public/hands/ (spec-explorer.md section 6.2):
//  - copies MediaPipe's WASM loader and binary from node_modules into public/hands/wasm/ (generated,
//    git-ignored), and
//  - checks that public/hands/hand_landmarker.task (committed) is the pinned official model.
// Vite copies public/ into dist/ as is. Nothing is downloaded: run by `predev` and `prebuild`.
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_FILE, checkModel, packFiles } from "./handsPackManifest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const OUT = join(ROOT, "public", "hands");

const files = packFiles(readdirSync(SRC));
mkdirSync(join(OUT, "wasm"), { recursive: true });
for (const f of files) copyFileSync(join(SRC, f), join(OUT, "wasm", f));

const model = checkModel(readFileSync(join(OUT, MODEL_FILE)));
if (!model.ok) {
  console.error(`public/hands/${MODEL_FILE} is not the pinned model (sha256 ${model.sha256}).`);
  process.exit(1);
}
console.log(`hand pack ready: ${files.length} runtime files, model ok`);
