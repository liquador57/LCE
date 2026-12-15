import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  MODEL_FILE,
  MODEL_SHA256,
  WASM_FILES,
  checkModel,
  packFiles,
} from "../../scripts/handsPackManifest.mjs";

describe("packFiles", () => {
  test("keeps only the classic loader and its wasm binary", () => {
    const listing = [
      "vision_wasm_internal.js",
      "vision_wasm_internal.wasm",
      "vision_wasm_module_internal.js",
      "vision_wasm_module_internal.wasm",
      "README.md",
    ];
    expect(packFiles(listing)).toEqual(["vision_wasm_internal.js", "vision_wasm_internal.wasm"]);
  });

  test("fails when a required file is missing", () => {
    expect(() => packFiles(["vision_wasm_internal.js"])).toThrow(/vision_wasm_internal\.wasm/);
  });

  test("the required list is the loader and the binary", () => {
    expect(WASM_FILES).toEqual(["vision_wasm_internal.js", "vision_wasm_internal.wasm"]);
  });
});

describe("checkModel", () => {
  test("rejects bytes that are not the pinned model", () => {
    const bytes = new TextEncoder().encode("not a model");
    const r = checkModel(bytes);
    expect(r.ok).toBe(false);
    expect(r.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  });

  test("accepts bytes whose hash matches the pin", () => {
    const bytes = new TextEncoder().encode("pretend model");
    const sha = createHash("sha256").update(bytes).digest("hex");
    expect(checkModel(bytes, sha)).toEqual({ ok: true, sha256: sha });
  });

  test("pins the official Google model", () => {
    expect(MODEL_FILE).toBe("hand_landmarker.task");
    expect(MODEL_SHA256).toBe("fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1");
  });
});
