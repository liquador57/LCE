// What the hand-tracking pack contains (spec-explorer.md section 6.2). Pure: no file system access,
// so the unit tests can check it. scripts/hands-pack.mjs does the copying.
import { createHash } from "node:crypto";

/** The model file in public/hands/, from Google's official bucket (see public/hands/MODEL.md). */
export const MODEL_FILE = "hand_landmarker.task";
/** SHA-256 of the float16 v1 model, as published by Google (byte-identical copy on Hugging Face). */
export const MODEL_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1";

/**
 * The MediaPipe runtime files the built app ships: the classic loader, because the built tracker is a
 * classic worker (vite.config.ts builds workers as iife).
 */
export const WASM_FILES = ["vision_wasm_internal.js", "vision_wasm_internal.wasm"];

/**
 * The ES-module variant, for the dev server only (it serves workers as modules). vite.config.ts removes
 * these from dist/, so builds never ship them.
 */
export const DEV_WASM_FILES = [
  "vision_wasm_module_internal.js",
  "vision_wasm_module_internal.wasm",
];

/** The files to copy from the package's wasm/ folder into public/hands/wasm/. Throws if one is missing. */
export function packFiles(listing) {
  const have = new Set(listing);
  const all = [...WASM_FILES, ...DEV_WASM_FILES];
  for (const f of all) {
    if (!have.has(f)) throw new Error(`@mediapipe/tasks-vision/wasm is missing ${f}`);
  }
  return all;
}

/** Checks the model bytes against the pinned hash (or `expected`, for tests). */
export function checkModel(bytes, expected = MODEL_SHA256) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { ok: sha256 === expected, sha256 };
}
