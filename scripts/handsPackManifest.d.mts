// Types for handsPackManifest.mjs (the scripts are plain JavaScript run by Node).
export declare const MODEL_FILE: string;
export declare const MODEL_SHA256: string;
export declare const WASM_FILES: readonly string[];
export declare const DEV_WASM_FILES: readonly string[];
export declare function packFiles(listing: readonly string[]): string[];
export declare function checkModel(
  bytes: Uint8Array,
  expected?: string,
): { ok: boolean; sha256: string };
